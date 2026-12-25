// ============================================================================
// Звук: синтез двигателя, шума дороги/ветра, радио (ло-фай / coldwave /
// помехи), щелчки. Всё процедурно — без внешних файлов.
// ============================================================================

export class Audio {
  constructor() {
    this.ready = false;
    this.station = 0;      // 0 — помехи, 1 — ло-фай, 2 — coldwave
    this.volume = 0.8;
  }

  init() {
    if (this.ready) return;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.master.connect(ctx.destination);

    // ---------- двигатель ----------
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineLP = ctx.createBiquadFilter();
    this.engineLP.type = 'lowpass';
    this.engineLP.frequency.value = 500;
    this.engineGain.connect(this.engineLP).connect(this.master);

    this.oscs = [];
    const types = ['sawtooth', 'sawtooth', 'square'];
    const gains = [0.5, 0.4, 0.25];
    for (let i = 0; i < 3; i++) {
      const o = ctx.createOscillator();
      o.type = types[i];
      o.frequency.value = 30;
      const g = ctx.createGain();
      g.gain.value = gains[i];
      o.connect(g).connect(this.engineGain);
      o.start();
      this.oscs.push(o);
    }
    // низкий рёв (суб)
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.value = 20;
    const subG = ctx.createGain();
    subG.gain.value = 0.5;
    sub.connect(subG).connect(this.engineGain);
    sub.start();
    this.sub = sub;

    // ---------- шум: ветер/снег ----------
    this.noiseBuf = this._makeNoise(2.5);
    this.windSrc = ctx.createBufferSource();
    this.windSrc.buffer = this.noiseBuf;
    this.windSrc.loop = true;
    this.windBP = ctx.createBiquadFilter();
    this.windBP.type = 'bandpass';
    this.windBP.frequency.value = 700;
    this.windBP.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.windSrc.connect(this.windBP).connect(this.windGain).connect(this.master);
    this.windSrc.start();

    // шуршание снега под арками
    this.snowSrc = ctx.createBufferSource();
    this.snowSrc.buffer = this.noiseBuf;
    this.snowSrc.loop = true;
    this.snowLP = ctx.createBiquadFilter();
    this.snowLP.type = 'lowpass';
    this.snowLP.frequency.value = 900;
    this.snowGain = ctx.createGain();
    this.snowGain.gain.value = 0;
    this.snowSrc.connect(this.snowLP).connect(this.snowGain).connect(this.master);
    this.snowSrc.start();

    // ---------- радио ----------
    this.radioGain = ctx.createGain();
    this.radioGain.gain.value = 0.0;
    // «кабель» радио через лоу-пасс + немного крэкла
    this.radioLP = ctx.createBiquadFilter();
    this.radioLP.type = 'lowpass';
    this.radioLP.frequency.value = 3200;
    this.radioLP.connect(this.radioGain).connect(this.master);

    // статика
    this.staticSrc = ctx.createBufferSource();
    this.staticSrc.buffer = this.noiseBuf;
    this.staticSrc.loop = true;
    this.staticBP = ctx.createBiquadFilter();
    this.staticBP.type = 'bandpass';
    this.staticBP.frequency.value = 1800;
    this.staticBP.Q.value = 0.4;
    this.staticGain = ctx.createGain();
    this.staticGain.gain.value = 0;
    this.staticSrc.connect(this.staticBP).connect(this.staticGain).connect(this.radioLP);
    this.staticSrc.start();

    // ло-фай: тёплые аккорды
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0;
    this.padLP = ctx.createBiquadFilter();
    this.padLP.type = 'lowpass';
    this.padLP.frequency.value = 900;
    this.padGain.connect(this.padLP).connect(this.radioLP);
    this.padOscs = [];
    for (let i = 0; i < 3; i++) {
      const o = ctx.createOscillator();
      o.type = i === 2 ? 'sine' : 'triangle';
      const g = ctx.createGain();
      g.gain.value = 0.22;
      o.connect(g).connect(this.padGain);
      o.start();
      this.padOscs.push({ o, g });
    }
    this._chordIdx = 0;
    this._chordTimer = 0;
    this.chords = [
      [130.8, 196.0, 261.6],   // Am-ish
      [116.5, 174.6, 233.1],   // Bb
      [130.8, 164.8, 220.0],   // Am/E
      [98.0, 146.8, 196.0],    // G
    ];

    // coldwave: арпеджио и бас
    this.arpGain = ctx.createGain();
    this.arpGain.gain.value = 0;
    this.arpLP = ctx.createBiquadFilter();
    this.arpLP.type = 'lowpass';
    this.arpLP.frequency.value = 2400;
    this.arpGain.connect(this.arpLP).connect(this.radioLP);
    this.arpOsc = ctx.createOscillator();
    this.arpOsc.type = 'square';
    this.arpOsc.frequency.value = 440;
    const arpG = ctx.createGain();
    arpG.gain.value = 0.12;
    this.arpOsc.connect(arpG).connect(this.arpGain);
    this.arpOsc.start();
    this.arpOsc.gainNode = arpG;
    this.bassOsc = ctx.createOscillator();
    this.bassOsc.type = 'triangle';
    this.bassOsc.frequency.value = 55;
    const bassG = ctx.createGain();
    bassG.gain.value = 0.3;
    this.bassOsc.connect(bassG).connect(this.arpGain);
    this.bassOsc.start();
    this._arpStep = 0;
    this._arpTimer = 0;
    this.arpNotes = [220, 330, 440, 392, 330, 550, 440, 330];
    this.bassNotes = [55, 55, 65.4, 49];

    // крэкл винила (для ло-фая)
    this.crackleGain = ctx.createGain();
    this.crackleGain.gain.value = 0;
    const crackleSrc = ctx.createBufferSource();
    crackleSrc.buffer = this.noiseBuf;
    crackleSrc.loop = true;
    const crackleHP = ctx.createBiquadFilter();
    crackleHP.type = 'highpass';
    crackleHP.frequency.value = 2500;
    crackleSrc.connect(crackleHP).connect(this.crackleGain).connect(this.radioLP);
    crackleSrc.start();
    // немного импульсов крэкла
    this._crackleTimer = 0;

    this.ready = true;
    this._applyStation();
  }

  _makeNoise(seconds) {
    const ctx = this.ctx;
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  cycleStation() {
    this.station = (this.station + 1) % 3;
    this._applyStation();
    return this.station;
  }
  _applyStation() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const g = (node, v, tc = 0.4) => {
      node.gain.cancelScheduledValues(t);
      node.gain.setTargetAtTime(v, t, tc);
    };
    g(this.staticGain, this.station === 0 ? 0.10 : 0.012);
    g(this.padGain, this.station === 1 ? 0.5 : 0);
    g(this.arpGain, this.station === 2 ? 0.5 : 0);
    g(this.crackleGain, this.station === 1 ? 0.05 : 0);
  }

  setRadioVolume(v) {
    if (!this.ready) return;
    this.radioGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.2);
  }

  // вызывается каждый кадр
  update(dt, vehicle) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const rpm = vehicle.rpm;
    // базовая частота: 4-цилиндровый, 2-я гармоника
    const f = (rpm / 60) * 2;
    const load = vehicle.input.throttle;
    this.oscs[0].frequency.setTargetAtTime(f, t, 0.03);
    this.oscs[1].frequency.setTargetAtTime(f * 1.5 + 1, t, 0.03);
    this.oscs[2].frequency.setTargetAtTime(f * 2, t, 0.03);
    this.sub.frequency.setTargetAtTime(Math.max(18, f * 0.5), t, 0.05);

    const engVol = 0.05 + load * 0.10 + (rpm > 1200 ? Math.min(0.08, (rpm - 1200) / 60000) : 0);
    this.engineGain.gain.setTargetAtTime(engVol, t, 0.05);
    this.engineLP.frequency.setTargetAtTime(320 + rpm * 0.16 + load * 700, t, 0.08);

    // ветер и снег
    const sp = vehicle.speed;
    this.windGain.gain.setTargetAtTime(Math.min(0.10, sp * 0.004), t, 0.2);
    this.windBP.frequency.setTargetAtTime(500 + sp * 45, t, 0.2);
    const snowAmt = Math.min(0.09, sp * 0.0035 + vehicle.sink * 0.04);
    this.snowGain.gain.setTargetAtTime(snowAmt, t, 0.15);

    // радио: аккорды / арп
    if (this.station === 1) {
      this._chordTimer += dt;
      if (this._chordTimer > 3.4) {
        this._chordTimer = 0;
        this._chordIdx = (this._chordIdx + 1) % this.chords.length;
        const ch = this.chords[this._chordIdx];
        for (let i = 0; i < 3; i++) {
          this.padOscs[i].o.frequency.setTargetAtTime(ch[i] * (i === 0 ? 1 : 1), t, 0.6);
        }
      }
      this._crackleTimer += dt;
      if (this._crackleTimer > 0.15 + Math.random() * 0.4) {
        this._crackleTimer = 0;
        const g = this.crackleGain.gain;
        g.cancelScheduledValues(t);
        g.setValueAtTime(0.25, t);
        g.setTargetAtTime(0.05, t, 0.03);
      }
    } else if (this.station === 2) {
      this._arpTimer += dt;
      if (this._arpTimer > 0.24) {
        this._arpTimer = 0;
        this._arpStep = (this._arpStep + 1) % this.arpNotes.length;
        this.arpOsc.frequency.setValueAtTime(this.arpNotes[this._arpStep], t);
        if (this._arpStep % 4 === 0) {
          const bi = (this._arpStep / 4) % this.bassNotes.length;
          this.bassOsc.frequency.setValueAtTime(this.bassNotes[bi], t);
        }
      }
    }
  }

  // щелчок реле/поворотника
  click(pitch = 1800, dur = 0.03, vol = 0.12) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = pitch;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  // глухой удар (отбойник, упор)
  thud(vol = 0.5) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 160;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    src.connect(lp).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 0.45);
  }

  // шуршание дворника
  swish(dir = 1) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = dir > 0 ? 2400 : 1700;
    bp.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.06, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t, Math.random());
    src.stop(t + 0.4);
  }
}
