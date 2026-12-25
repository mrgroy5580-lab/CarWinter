// ============================================================================
// Управление: клавиатура (плавные кривые) + геймпад.
// ============================================================================

export class Controls {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set();      // нажаты в этом кадре
    this.state = {
      throttle: 0, brake: 0, steer: 0, handbrake: false,
      gearUp: false, gearDown: false,
    };
    this.steerValue = 0;           // сглаженное значение руля -1..1
    this.enabled = false;

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      this.pressed.add(e.code);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab'].includes(e.code)) {
        e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  wasPressed(code) { return this.pressed.has(code); }
  endFrame() { this.pressed.clear(); }

  down(...codes) { return codes.some((c) => this.keys.has(c)); }

  update(dt) {
    const pad = this._gamepad();

    // газ / тормоз
    let throttle = 0, brake = 0, steerT = 0, handbrake = false;
    if (this.enabled) {
      if (this.down('KeyW', 'ArrowUp')) throttle = 1;
      if (this.down('KeyS', 'ArrowDown')) brake = 1;
      if (this.down('KeyA', 'ArrowLeft')) steerT = -1;
      if (this.down('KeyD', 'ArrowRight')) steerT = 1;
      handbrake = this.down('Space');

      if (pad) {
        const dz = (v) => (Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88);
        steerT = dz(pad.axes[0]) || steerT;
        throttle = Math.max(throttle, pad.buttons[7]?.value ?? 0);
        brake = Math.max(brake, pad.buttons[6]?.value ?? 0);
        handbrake = handbrake || !!pad.buttons[0]?.pressed;
        this.state.gearUp = this.down('ShiftLeft', 'ShiftRight') || !!pad.buttons[5]?.pressed;
        this.state.gearDown = this.down('ControlLeft', 'ControlRight') || !!pad.buttons[4]?.pressed;
      }
    }
    // плавное удержание угла (эмуляция руля с клавиатуры)
    const lambda = steerT === 0 ? 7.5 : 5.5;
    this.steerValue += (steerT - this.steerValue) * Math.min(1, dt * lambda);

    this.state.throttle = throttle;
    this.state.brake = brake;
    this.state.steer = Math.abs(this.steerValue) < 0.004 ? 0 : this.steerValue;
    this.state.handbrake = handbrake;
    if (!pad) {
      this.state.gearUp = this.down('ShiftLeft', 'ShiftRight');
      this.state.gearDown = this.down('ControlLeft', 'ControlRight');
    }
  }

  _gamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) if (p && p.connected) return p;
    return null;
  }
}
