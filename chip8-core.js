// Chip-8 emulation core. No DOM: in the browser this exposes a global
// Chip8, in Node it is required as a module.

// Standard 8x5 font set for the hex digits 0-F. Each byte is one row,
// most significant bit = leftmost pixel.
const FONT = [
    0xF0, 0x90, 0x90, 0x90, 0xF0, // 0
    0x20, 0x60, 0x20, 0x20, 0x70, // 1
    0xF0, 0x10, 0xF0, 0x80, 0xF0, // 2
    0xF0, 0x10, 0xF0, 0x10, 0xF0, // 3
    0x90, 0x90, 0xF0, 0x10, 0x10, // 4
    0xF0, 0x80, 0xF0, 0x10, 0xF0, // 5
    0xF0, 0x80, 0xF0, 0x90, 0xF0, // 6
    0xF0, 0x10, 0x20, 0x40, 0x40, // 7
    0xF0, 0x90, 0xF0, 0x90, 0xF0, // 8
    0xF0, 0x90, 0xF0, 0x10, 0xF0, // 9
    0xF0, 0x90, 0xF0, 0x90, 0x90, // A
    0xE0, 0x90, 0xE0, 0x90, 0xE0, // B
    0xF0, 0x80, 0x80, 0x80, 0xF0, // C
    0xE0, 0x90, 0x90, 0x90, 0xE0, // D
    0xF0, 0x80, 0xF0, 0x80, 0xF0, // E
    0xF0, 0x80, 0xF0, 0x80, 0x80  // F
];

function Chip8() {
    this.reset();
}

// Chip-8 addresses are 12 bits wide. Keep the hardware dimensions and
// addresses in one place so the opcode implementations stay readable.
Chip8.MEMORY_SIZE = 0x1000;
Chip8.ROM_START = 0x200;
Chip8.FONT_START = 0x50;
Chip8.SCREEN_WIDTH = 64;
Chip8.SCREEN_HEIGHT = 32;
Chip8.REGISTER_COUNT = 16;
Chip8.STACK_SIZE = 16;
Chip8.ADDRESS_MASK = Chip8.MEMORY_SIZE - 1;

Chip8.validateRom = function (rom) {
    if (rom && rom.length > Chip8.MEMORY_SIZE - Chip8.ROM_START)
        throw new Error("ROM does not fit in CHIP-8 memory");
};

Chip8.prototype.reset = function (rom) {
    Chip8.validateRom(rom);
    this.memory = new Uint8Array(Chip8.MEMORY_SIZE);
    for (let i = 0; i < FONT.length; i++)
        this.memory[Chip8.FONT_START + i] = FONT[i];
    if (rom)
        this.loadRom(rom);

    this.V = new Array(Chip8.REGISTER_COUNT).fill(0);
    this.I = 0x0;
    this.pc = Chip8.ROM_START;

    this.stack = new Array(Chip8.STACK_SIZE);
    this.sp = 0;

    this.delayTimer = 0;
    this.soundTimer = 0;

    this.screen = new Uint8Array(Chip8.SCREEN_WIDTH * Chip8.SCREEN_HEIGHT);

    this.keys = {};
    this.waitingForKey = false;
    this.keyTarget = 0;
    this.pcHeld = false;
};

Chip8.prototype.loadRom = function (rom) {
    Chip8.validateRom(rom);
    for (let i = 0; i < rom.length; i++)
        this.memory[Chip8.ROM_START + i] = rom[i];
};

Chip8.prototype.keyDown = function (key) {
    this.keys[key] = true;
    if (this.waitingForKey) {
        this.V[this.keyTarget] = parseInt(key, 16);
        this.waitingForKey = false;
        return "Key wait: V" + this.keyTarget + " = " + this.V[this.keyTarget].toString(16);
    }
    return null;
};

Chip8.prototype.keyUp = function (key) {
    this.keys[key] = false;
};

Chip8.prototype.isKeyPressed = function (key) {
    return this.keys[key.toString(16).toUpperCase()] === true;
};

Chip8.prototype.drawSprite = function (xReg, yReg, rows) {
    const x = this.V[xReg] % Chip8.SCREEN_WIDTH;
    const y = this.V[yReg] % Chip8.SCREEN_HEIGHT;
    this.V[0xf] = 0;

    for (let row = 0; row < rows; row++) {
        const byte = this.memory[(this.I + row) & Chip8.ADDRESS_MASK];
        for (let col = 0; col < 8; col++) {
            if (!(byte & (0x80 >> col)))
                continue;

            const px = (x + col) % Chip8.SCREEN_WIDTH;
            const py = (y + row) % Chip8.SCREEN_HEIGHT;
            const screenIndex = py * Chip8.SCREEN_WIDTH + px;
            if (this.screen[screenIndex])
                this.V[0xf] = 1;
            this.screen[screenIndex] ^= 1;
        }
    }
    return "Draws " + rows + " row sprite from I (" + this.I.toString(16) + ") at (" + x + "," + y + "), VF = " + this.V[0xf];
};

Chip8.prototype.run = function (opcode) {
    const opcodeFamily = opcode >> 12;
    const x = (opcode >> 8) & 0xf;
    const y = (opcode >> 4) & 0xf;
    const nn = opcode & 0xff;
    const nnn = opcode & Chip8.ADDRESS_MASK;
    const n = opcode & 0xf;

    switch (opcodeFamily) {
        case 0x0:
            // 00E0    Clears the screen.
            if (opcode === 0x00e0) {
                this.screen.fill(0);
                return "Clears the screen";
            }

            // 00EE    Returns from a subroutine.
            if (opcode === 0x00ee) {
                // A return with an empty stack has no valid return address
                // (a buggy ROM). Report it and fall through to the next
                // opcode instead of popping a stale slot.
                if (this.sp === 0)
                    return "!!! 00EE with an empty stack, ignoring !!!";
                this.sp = (this.sp - 1 + Chip8.STACK_SIZE) % Chip8.STACK_SIZE;
                this.pc = this.stack[this.sp];
                this.pcHeld = true;
                return "Returns from a subroutine to " + this.pc.toString(16);
            }
            break;

        // 1NNN    Jumps to address NNN.
        case 0x1:
            this.pc = nnn;
            this.pcHeld = true;
            return "Jumps to address " + nnn.toString(16);

        // 2NNN    Calls subroutine at NNN.
        case 0x2:
            this.stack[this.sp] = this.pc + 2;
            this.sp = (this.sp + 1) % Chip8.STACK_SIZE;
            this.pc = nnn;
            this.pcHeld = true;
            return "Calls subroutine at " + nnn.toString(16);

        // 3XNN    Skips the next instruction if VX equals NN.
        case 0x3:
            if (this.V[x] === nn)
                this.pc += 2;
            return "Skips the next instruction if V" + x + " (" + this.V[x].toString(16) + ") equals " + nn.toString(16);

        // 4XNN    Skips the next instruction if VX doesn't equal NN.
        case 0x4:
            if (this.V[x] !== nn)
                this.pc += 2;
            return "Skips the next instruction if V" + x + " (" + this.V[x].toString(16) + ") doesn't equal " + nn.toString(16);

        // 5XY0    Skips the next instruction if VX equals VY.
        case 0x5:
            if (n !== 0)
                break;
            if (this.V[x] === this.V[y])
                this.pc += 2;
            return "Skips the next instruction if V" + x + " (" + this.V[x].toString(16) + ") equals V" + y + " (" + this.V[y].toString(16) + ")";

        // 6XNN    Sets VX to NN.
        case 0x6:
            this.V[x] = nn;
            return "Sets V" + x + " to " + nn.toString(16);

        // 7XNN    Adds NN to VX.
        case 0x7:
            this.V[x] = (this.V[x] + nn) & 0xff;
            return "Adds " + nn.toString(16) + " to V" + x + ", V" + x + " = " + this.V[x].toString(16);

        // 8XYn    Bitwise and arithmetic operations.
        case 0x8:
            switch (n) {
                // 8XY0    Sets VX to the value of VY.
                case 0x0:
                    this.V[x] = this.V[y];
                    return "Sets V" + x + " to the value of V" + y;
                // 8XY1    Sets VX to VX or VY.
                case 0x1:
                    this.V[x] = this.V[x] | this.V[y];
                    return "Sets V" + x + " to V" + x + " or V" + y + ", V" + x + " = " + this.V[x].toString(16);
                // 8XY2    Sets VX to VX and VY.
                case 0x2:
                    this.V[x] = this.V[x] & this.V[y];
                    return "Sets V" + x + " to V" + x + " and V" + y + ", V" + x + " = " + this.V[x].toString(16);
                // 8XY3    Sets VX to VX xor VY.
                case 0x3:
                    this.V[x] = this.V[x] ^ this.V[y];
                    return "Sets V" + x + " to V" + x + " xor V" + y + ", V" + x + " = " + this.V[x].toString(16);
                // 8XY4    Adds VY to VX. VF is set to 1 when there's a carry, and to 0 when there isn't.
                case 0x4: {
                    const sum = this.V[x] + this.V[y];
                    this.V[0xf] = (sum & 0x100) ? 1 : 0;
                    this.V[x] = sum & 0xff;
                    return "Adds V" + y + " to V" + x + ", V" + x + " = " + this.V[x].toString(16) + ", VF = " + this.V[0xf];
                }
                // 8XY5    VY is subtracted from VX. VF is set to 0 when there's a borrow, and 1 when there isn't.
                case 0x5:
                    this.V[0xf] = (this.V[x] >= this.V[y]) ? 1 : 0;
                    this.V[x] = (this.V[x] - this.V[y]) & 0xff;
                    return "Subtracts V" + y + " from V" + x + ", V" + x + " = " + this.V[x].toString(16) + ", VF = " + this.V[0xf];
                // 8XY6    Shifts VX right by one. VF is set to the value of the least significant bit of VX before the shift.
                case 0x6:
                    this.V[0xf] = this.V[x] & 1;
                    this.V[x] = this.V[x] >> 1;
                    return "Shifts V" + x + " right by one, V" + x + " = " + this.V[x].toString(16) + ", VF = " + this.V[0xf];
                // 8XY7    Sets VX to VY minus VX. VF is set to 0 when there's a borrow, and 1 when there isn't.
                case 0x7:
                    this.V[0xf] = (this.V[y] >= this.V[x]) ? 1 : 0;
                    this.V[x] = (this.V[y] - this.V[x]) & 0xff;
                    return "Subtracts V" + x + " from V" + y + ", V" + x + " = " + this.V[x].toString(16) + ", VF = " + this.V[0xf];
                // 8XYE    Shifts VX left by one. VF is set to the value of the most significant bit of VX before the shift.
                case 0xe:
                    this.V[0xf] = (this.V[x] & 0x80) ? 1 : 0;
                    this.V[x] = (this.V[x] << 1) & 0xff;
                    return "Shifts V" + x + " left by one, V" + x + " = " + this.V[x].toString(16) + ", VF = " + this.V[0xf];
            }
            break;

        // 9XY0    Skips the next instruction if VX doesn't equal VY.
        case 0x9:
            if (n !== 0)
                break;
            if (this.V[x] !== this.V[y])
                this.pc += 2;
            return "Skips the next instruction if V" + x + " (" + this.V[x].toString(16) + ") doesn't equal V" + y + " (" + this.V[y].toString(16) + ")";

        // ANNN    Sets I to the address NNN.
        case 0xa:
            this.I = nnn;
            return "Sets I to the address " + nnn.toString(16);

        // BNNN    Jumps to the address NNN plus V0.
        case 0xb:
            this.pc = nnn + this.V[0];
            this.pcHeld = true;
            return "Jumps to address " + this.pc.toString(16) + " (NNN + V0)";

        // CXNN    Sets VX to the result of a bitwise and operation on a random number and NN.
        case 0xc:
            this.V[x] = Math.floor(Math.random() * 256) & nn;
            return "Sets V" + x + " to a random number and " + nn.toString(16) + ", V" + x + " = " + this.V[x].toString(16);

        // DXYN    Draws a sprite at position (VX, VY) in memory at I.
        case 0xd:
            return this.drawSprite(x, y, n);

        // EX9E    Skips the next instruction if the key stored in VX is pressed.
        // EXA1    Skips the next instruction if the key stored in VX isn't pressed.
        case 0xe:
            if (nn === 0x9e) {
                if (this.isKeyPressed(this.V[x]))
                    this.pc += 2;
                return "Skips the next instruction if key V" + x + " (" + (this.V[x] & 0xf).toString(16) + ") is pressed";
            }
            if (nn === 0xa1) {
                if (!this.isKeyPressed(this.V[x]))
                    this.pc += 2;
                return "Skips the next instruction if key V" + x + " (" + (this.V[x] & 0xf).toString(16) + ") isn't pressed";
            }
            break;

        // FXNN    Extended operations.
        case 0xf:
            switch (nn) {
                // FX07    Sets VX to the value of the delay timer.
                case 0x07:
                    this.V[x] = this.delayTimer;
                    return "Sets V" + x + " to the value of the delay timer (" + this.delayTimer + ")";
                // FX0A    A key press is awaited, and then stored in VX.
                case 0x0a:
                    this.waitingForKey = true;
                    this.keyTarget = x;
                    return "Waits for a key press to be stored in V" + x;
                // FX15    Sets the delay timer to VX.
                case 0x15:
                    this.delayTimer = this.V[x];
                    return "Sets the delay timer to V" + x + " (" + this.V[x] + ")";
                // FX18    Sets the sound timer to VX.
                case 0x18:
                    this.soundTimer = this.V[x];
                    return "Sets the sound timer to V" + x + " (" + this.V[x] + ")";
                // FX1E    Adds VX to I.
                case 0x1e:
                    this.I = (this.I + this.V[x]) & Chip8.ADDRESS_MASK;
                    return "Adds V" + x + " to I, I = " + this.I.toString(16);
                // FX29    Sets I to the location of the sprite for the character in VX.
                // Each glyph is 5 bytes, so the font spans 0x50-0x9F.
                case 0x29:
                    this.I = Chip8.FONT_START + (this.V[x] & 0xf) * 5;
                    return "Sets I to the sprite for the character in V" + x + " (" + (this.V[x] & 0xf).toString(16) + "), I = " + this.I.toString(16);
                // FX33    Stores the BCD representation of VX at I, I+1, I+2.
                case 0x33:
                    this.memory[this.I] = Math.floor(this.V[x] / 100);
                    this.memory[this.I + 1] = Math.floor(this.V[x] / 10) % 10;
                    this.memory[this.I + 2] = this.V[x] % 10;
                    return "Stores the BCD of V" + x + " (" + this.V[x] + ") at I (" + this.I.toString(16) + "), I+1, I+2";
                // FX55    Stores V0 to VX in memory starting at address I.
                case 0x55: {
                    for (let i = 0; i <= x; i++)
                        this.memory[this.I + i] = this.V[i];
                    return "Stores V0..V" + x + " in memory starting at I (" + this.I.toString(16) + ")";
                }
                // FX65    Fills V0 to VX with values from memory starting at address I.
                case 0x65: {
                    for (let j = 0; j <= x; j++)
                        this.V[j] = this.memory[this.I + j];
                    return "Fills V0..V" + x + " with values from memory starting at I (" + this.I.toString(16) + ")";
                }
            }
            break;
    }

    return "!!! Unknown op code !!!";
};

Chip8.prototype.step = function () {
    if (!Number.isFinite(this.pc)) {
        const message = "!!! Fatal: pc is not a number (" + this.pc + "), resetting !!!";
        this.reset();
        return message;
    }

    this.pc &= Chip8.ADDRESS_MASK;
    const address = this.pc;
    const nextAddress = (address + 1) & Chip8.ADDRESS_MASK;
    const opcode = (this.memory[address] << 8) | this.memory[nextAddress];
    const description = this.run(opcode);
    const line = address.toString(16) + ":" + opcode.toString(16) + " " + description;

    if (!this.pcHeld)
        this.pc += 2;
    this.pcHeld = false;
    return line;
};

Chip8.prototype.tickTimers = function () {
    if (this.delayTimer > 0)
        this.delayTimer -= 1;
    if (this.soundTimer > 0)
        this.soundTimer -= 1;
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = Chip8;
}
