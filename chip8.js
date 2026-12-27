const cpu = new Chip8();
let currentRom = null;
let romLoadSequence = 0;

const canvas = document.getElementById("output");
const ctx = canvas.getContext("2d");
const runButton = document.getElementById("btn-run");
const pauseButton = document.getElementById("btn-pause");
const stepButton = document.getElementById("btn-step");
const resetButton = document.getElementById("btn-reset");
const romSelect = document.getElementById("rom-select");
const speedSelect = document.getElementById("speed-select");
const logElement = document.getElementById("log");

const SCREEN_WIDTH = Chip8.SCREEN_WIDTH;
const SCREEN_HEIGHT = Chip8.SCREEN_HEIGHT;
const BASE_STEP_MS = 1000 / 60;
const TIMER_INTERVAL_MS = 1000 / 60;
const MAX_FRAME_GAP_MS = 250;
const MAX_STEPS_PER_FRAME = 1000;
const MAX_LOG_NODES = 100;
const MAX_LOG_LINES_PER_FRAME = 10;
const SPEEDS = [2, 10, 100, 1000];

let speed = 2;
let stepMs = BASE_STEP_MS / speed;
let running = true;

// Instruction pacing follows the selected speed; timers always follow 60 Hz.
const timing = {
    previousFrameTime: 0,
    instructionMs: 0,
    timerMs: 0
};

function resetTiming(now) {
    timing.previousFrameTime = now;
    timing.instructionMs = 0;
    timing.timerMs = 0;
}

function loadRom(name) {
    const sequence = ++romLoadSequence;
    loadRomFile(name)
        .then(function (bytes) {
            if (sequence !== romLoadSequence)
                return; // A newer ROM was selected while this one was loading.

            cpu.reset(bytes);
            currentRom = bytes;
            resetTiming(performance.now());
            log("Loaded " + name + " (" + bytes.length + " bytes)");
        })
        .catch(function (err) {
            if (sequence === romLoadSequence)
                log(err.message);
        });
}

function render() {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, SCREEN_WIDTH, SCREEN_HEIGHT);
    ctx.fillStyle = "#fff";

    for (let y = 0; y < SCREEN_HEIGHT; y++) {
        for (let x = 0; x < SCREEN_WIDTH; x++) {
            if (cpu.screen[y * SCREEN_WIDTH + x])
                ctx.fillRect(x, y, 1, 1);
        }
    }
}

function advanceTimers(elapsedMs) {
    timing.timerMs += elapsedMs;
    while (timing.timerMs >= TIMER_INTERVAL_MS) {
        timing.timerMs -= TIMER_INTERVAL_MS;
        cpu.tickTimers();
    }
}

function executeInstructions(elapsedMs) {
    timing.instructionMs += elapsedMs;
    let steps = 0;
    let logged = 0;

    while (timing.instructionMs >= stepMs && steps < MAX_STEPS_PER_FRAME) {
        timing.instructionMs -= stepMs;
        if (currentRom && !cpu.waitingForKey) {
            const line = cpu.step();
            if (logged < MAX_LOG_LINES_PER_FRAME) {
                log(line);
                logged += 1;
            }
        }
        steps += 1;
    }

    // Do not let a slow frame create an ever-growing backlog at high speeds.
    if (steps === MAX_STEPS_PER_FRAME && timing.instructionMs >= stepMs)
        timing.instructionMs %= stepMs;
}

function frame(now) {
    const elapsedMs = Math.max(0, now - timing.previousFrameTime);
    timing.previousFrameTime = now;

    if (!running) {
        timing.instructionMs = 0;
        timing.timerMs = 0;
    } else if (elapsedMs > MAX_FRAME_GAP_MS) {
        // Discard time spent in a background tab or a stalled frame.
        resetTiming(now);
    } else {
        advanceTimers(elapsedMs);
        executeInstructions(elapsedMs);
    }

    render();
    requestAnimationFrame(frame);
}

function doRun() {
    running = true;
    resetTiming(performance.now());
    updateButtons();
}

function doPause() {
    running = false;
    resetTiming(performance.now());
    updateButtons();
}

function doReset() {
    if (!currentRom)
        return;

    cpu.reset(currentRom);
    resetTiming(performance.now());
}

function doStep() {
    if (running || !currentRom)
        return;

    cpu.tickTimers();
    if (!cpu.waitingForKey)
        log(cpu.step());
}

function updateButtons() {
    runButton.disabled = running;
    pauseButton.disabled = !running;
    stepButton.disabled = running;
}

function keyDown(event) {
    if (event.code === "KeyR") {
        if (currentRom) {
            cpu.reset(currentRom);
            resetTiming(performance.now());
        }
        return;
    }

    const key = keyMap[event.code];
    if (key === undefined)
        return;

    const message = cpu.keyDown(key);
    if (message !== null)
        log(message);
}

function keyUp(event) {
    const key = keyMap[event.code];
    if (key !== undefined)
        cpu.keyUp(key);
}

function log(text) {
    logElement.appendChild(document.createTextNode(text));
    logElement.appendChild(document.createElement("br"));
    while (logElement.childNodes.length > MAX_LOG_NODES)
        logElement.removeChild(logElement.firstChild);
}

function setUrlParam(name, value) {
    const url = new URL(window.location);
    url.searchParams.set(name, value);
    history.replaceState(null, "", url);
}

for (const name of ROMS) {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    romSelect.appendChild(option);
}

const urlParams = new URLSearchParams(window.location.search);
const requestedRom = urlParams.get("rom");
const initialRom = ROMS.indexOf(requestedRom) !== -1 ? requestedRom : DEFAULT_ROM;
if (requestedRom !== null && initialRom !== requestedRom)
    log("Unknown rom: " + requestedRom + " — using " + initialRom);

romSelect.value = initialRom;
romSelect.addEventListener("change", function () {
    const name = romSelect.value;
    loadRom(name);
    setUrlParam("rom", name);
});

for (const value of SPEEDS) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value + "x";
    speedSelect.appendChild(option);
}

const requestedSpeed = Number.parseInt(urlParams.get("speed"), 10);
const initialSpeed = SPEEDS.indexOf(requestedSpeed) !== -1 ? requestedSpeed : speed;
if (!Number.isNaN(requestedSpeed) && initialSpeed !== requestedSpeed)
    log("Unknown speed: " + requestedSpeed + " — using " + initialSpeed + "x");

speed = initialSpeed;
stepMs = BASE_STEP_MS / speed;
speedSelect.value = String(speed);
speedSelect.addEventListener("change", function () {
    speed = Number.parseInt(speedSelect.value, 10);
    stepMs = BASE_STEP_MS / speed;
    resetTiming(performance.now());
    setUrlParam("speed", String(speed));
});

runButton.addEventListener("click", doRun);
pauseButton.addEventListener("click", doPause);
stepButton.addEventListener("click", doStep);
resetButton.addEventListener("click", doReset);
document.addEventListener("keydown", keyDown);
document.addEventListener("keyup", keyUp);

resetTiming(performance.now());
updateButtons();
loadRom(initialRom);
requestAnimationFrame(frame);
