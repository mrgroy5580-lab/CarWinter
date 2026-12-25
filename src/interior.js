// ============================================================================
// Салон: торпедо с живыми приборами, руль, дворники, изморозь на лобовом,
// кружка с паром. Всё крепится к корпусу — кивает вместе с кузовом.
// ============================================================================

import * as THREE from 'three';
import { damp, clamp, lerp } from './utils.js';

export class Interior {
  constructor(bodyGroup) {
    this.g = new THREE.Group();
    bodyGroup.add(this.g);
    this.visible = true;
    this.frost = 0.1;          // 0..1 — сколько изморози (старт: лёгкая конденсация, обзор открыт)
    this.wiperPhase = 0;
    this.wiperDir = 1;
    this._frostTimer = 0;
    this._swishSide = 0;

    const dark = new THREE.MeshStandardMaterial({ color: 0x121316, roughness: 0.95 });
    const darker = new THREE.MeshStandardMaterial({ color: 0x0a0b0d, roughness: 1 });

    // ---------- торпедо ----------
    const dash = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.34, 0.5), dark);
    dash.position.set(0, 0.05, 0.72);
    dash.rotation.x = -0.12;
    this.g.add(dash);
    // верхняя панель (капот виднеется за ней)
    const dashTop = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.06, 0.62), darker);
    dashTop.position.set(0, 0.24, 0.78);
    dashTop.rotation.x = -0.22;
    this.g.add(dashTop);

    // ---------- приборы (canvas) ----------
    this.gaugeCanvas = document.createElement('canvas');
    this.gaugeCanvas.width = 512; this.gaugeCanvas.height = 256;
    this.gaugeTex = new THREE.CanvasTexture(this.gaugeCanvas);
    this.gaugeTex.colorSpace = THREE.SRGBColorSpace;
    const gaugeMat = new THREE.MeshBasicMaterial({ map: this.gaugeTex });
    this.gauge = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.26), gaugeMat);
    this.gauge.position.set(-0.36, 0.10, 0.60);
    this.gauge.rotation.x = -0.28;
    this.g.add(this.gauge);
    // подсветка приборов
    const glow = new THREE.PointLight(0xffa050, 0.35, 1.4);
    glow.position.set(-0.36, 0.2, 0.55);
    this.g.add(glow);
    this.gaugeGlow = glow;

    // ---------- руль ----------
    this.steerGroup = new THREE.Group();
    this.steerGroup.position.set(-0.36, 0.10, 0.46);
    this.steerGroup.rotation.x = 0.36;
    this.g.add(this.steerGroup);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.7 });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.185, 0.021, 10, 32), wheelMat);
    this.steerGroup.add(rim);
    for (let i = 0; i < 3; i++) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.028, 0.016), wheelMat);
      const a = (i / 3) * Math.PI * 2 + Math.PI / 2;
      spoke.position.set(Math.cos(a) * 0.09, Math.sin(a) * 0.09, 0);
      spoke.rotation.z = a;
      this.steerGroup.add(spoke);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 12), wheelMat);
    hub.rotation.x = Math.PI / 2;
    this.steerGroup.add(hub);

    // ---------- стеклоподъёмники / двери салона ----------
    const doorL = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.62, 1.5), dark);
    doorL.position.set(-0.78, -0.05, -0.15);
    this.g.add(doorL);
    const doorR = doorL.clone();
    doorR.position.x = 0.78;
    this.g.add(doorR);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.07, 1.7), darker);
    roof.position.set(0, 0.72, -0.25);
    this.g.add(roof);
    const rearWall = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.8, 0.08), darker);
    rearWall.position.set(0, 0.2, -1.05);
    this.g.add(rearWall);
    // стойки A
    for (const sx of [-1, 1]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.9, 0.1), dark);
      pillar.position.set(sx * 0.76, 0.42, 0.62);
      pillar.rotation.x = -0.42;
      pillar.rotation.z = sx * 0.08;
      this.g.add(pillar);
    }
    // пол
    const floor = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.06, 1.8), darker);
    floor.position.set(0, -0.5, -0.2);
    this.g.add(floor);

    // ---------- кружка на торпедо ----------
    const mugMat = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.45, metalness: 0.6 });
    this.mug = new THREE.Group();
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.038, 0.1, 14), mugMat);
    this.mug.add(cup);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.008, 8, 16), mugMat);
    handle.position.set(0.05, 0, 0);
    handle.rotation.y = Math.PI / 2;
    this.mug.add(handle);
    this.mug.position.set(0.34, 0.30, 0.78);
    this.g.add(this.mug);
    // пар
    this.steam = [];
    const steamMat = new THREE.SpriteMaterial({
      color: 0xdfe8f0, transparent: true, opacity: 0.3, depthWrite: false,
    });
    for (let i = 0; i < 6; i++) {
      const s = new THREE.Sprite(steamMat.clone());
      s.scale.set(0.05, 0.05, 1);
      s.position.copy(this.mug.position);
      this.g.add(s);
      this.steam.push({ s, t: i / 6 });
    }

    // ---------- дворники на лобовом ----------
    this.wipers = [];
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: 0.8 });
    for (const sx of [-0.34, 0.34]) {
      const pivot = new THREE.Group();
      pivot.position.set(sx, 0.06, 1.0);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.5, 0.014), bladeMat);
      blade.position.y = 0.26;
      pivot.add(blade);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.3, 0.02), bladeMat);
      arm.position.y = 0.12;
      arm.position.z = 0.01;
      pivot.add(arm);
      pivot.rotation.z = sx < 0 ? 0.5 : -0.5;
      this.g.add(pivot);
      this.wipers.push({ pivot, base: sx < 0 ? 0.55 : -0.55, sx });
    }

    // ---------- изморозь на лобовом ----------
    this.frostCanvas = document.createElement('canvas');
    this.frostCanvas.width = 512; this.frostCanvas.height = 288;
    this.fctx = this.frostCanvas.getContext('2d');
    this.frostTex = new THREE.CanvasTexture(this.frostCanvas);
    this.frostTex.colorSpace = THREE.SRGBColorSpace;
    this._paintFrostBase();
    const frostMat = new THREE.MeshBasicMaterial({
      map: this.frostTex, transparent: true, opacity: 0.85,
      depthWrite: false, side: THREE.DoubleSide,
    });
    this.frostPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.85), frostMat);
    this.frostPlane.position.set(0, 0.36, 0.99);
    this.frostPlane.rotation.x = -0.30;
    this.g.add(this.frostPlane);

    this._drawnGauge = 0;
  }

  // базовый узор изморози по краям
  _paintFrostBase() {
    const ctx = this.fctx;
    const W = this.frostCanvas.width, H = this.frostCanvas.height;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = 'rgba(225,238,250,0.85)';
    // углы
    const corner = (cx, cy, r) => {
      const grd = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r);
      grd.addColorStop(0, 'rgba(230,242,252,0.9)');
      grd.addColorStop(0.6, 'rgba(230,242,252,0.55)');
      grd.addColorStop(1, 'rgba(230,242,252,0)');
      ctx.fillStyle = grd;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    };
    corner(0, 0, 240); corner(W, 0, 240);
    corner(0, H, 220); corner(W, H, 220);
    // кристаллы по краям
    ctx.strokeStyle = 'rgba(240,248,255,0.65)';
    for (let i = 0; i < 130; i++) {
      const edge = Math.random();
      let x, y;
      if (edge < 0.25) { x = Math.random() * W; y = Math.random() * 60; }
      else if (edge < 0.5) { x = Math.random() * W; y = H - Math.random() * 60; }
      else if (edge < 0.75) { x = Math.random() * 70; y = Math.random() * H; }
      else { x = W - Math.random() * 70; y = Math.random() * H; }
      ctx.beginPath();
      const len = 6 + Math.random() * 16;
      const a = Math.random() * Math.PI * 2;
      ctx.moveTo(x, y);
      ctx.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len);
      ctx.stroke();
    }
  }

  setVisible(v) {
    this.visible = v;
    this.g.visible = v;
  }

  // =====================================================================
  update(dt, time, vehicle, opts = {}) {
    if (!this.visible) return;

    // руль
    this.steerGroup.rotation.z = -vehicle.steerAngle * 3.6;

    // приборы (12 Гц достаточно)
    this._drawnGauge -= dt;
    if (this._drawnGauge <= 0) {
      this._drawnGauge = 1 / 12;
      this._drawGauges(vehicle);
      this.gaugeTex.needsUpdate = true;
    }

    // изморозь: копится без печки, тает с ней; дворники счищают
    const heater = vehicle.heaterOn;
    const wipersOn = vehicle.wiperMode > 0;
    const grow = heater ? -0.10 : 0.004;   // без печки стекло запотевает ~за 4 мин
    this.frost = clamp(this.frost + grow * dt, 0, 1);
    if (wipersOn) {
      this.frost = clamp(this.frost - 0.045 * dt * vehicle.wiperMode, 0, 1);
    }
    this.frostPlane.material.opacity = 0.9 * this.frost;
    this.frostPlane.visible = this.frost > 0.02;

    // дворники
    if (wipersOn) {
      const freq = vehicle.wiperMode === 1 ? 1.1 : 1.9;
      const prev = this.wiperPhase;
      this.wiperPhase += dt * freq;
      const s = Math.sin(this.wiperPhase * Math.PI * 2);
      for (const w of this.wipers) {
        w.pivot.rotation.z = w.base + s * 0.62 * (w.sx < 0 ? 1 : -1) * -1;
      }
      // звук на развороте
      const sideNow = Math.sign(Math.cos(this.wiperPhase * Math.PI * 2));
      if (sideNow !== this._swishSide) {
        this._swishSide = sideNow;
        opts.audio?.swish(sideNow);
      }
    }

    // пар от кружки
    for (const st of this.steam) {
      st.t += dt * 0.35;
      if (st.t > 1) st.t -= 1;
      const t = st.t;
      st.s.position.set(
        this.mug.position.x + Math.sin(t * 6 + st.t * 10) * 0.015 * t,
        this.mug.position.y + 0.06 + t * 0.28,
        this.mug.position.z + Math.cos(t * 5) * 0.012 * t
      );
      st.s.material.opacity = 0.28 * (1 - t) * (1 - this.frost * 0.3);
      const sc = 0.03 + t * 0.09;
      st.s.scale.set(sc, sc, 1);
    }

    // лёгкая вибрация торпедо на кочках
    const bump = Math.min(1, vehicle.speed / 20) * 0.004;
    this.g.position.y = Math.sin(time * 31) * bump * Math.random();
    this.g.position.x = Math.sin(time * 47) * bump * 0.6 * Math.random();
  }

  _drawGauges(v) {
    const ctx = this.fctx2 || (this.fctx2 = this.gaugeCanvas.getContext('2d'));
    const W = 512, H = 256;
    ctx.fillStyle = '#0b0c0e';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = '#2a2d33';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, W - 8, H - 8);

    const drawDial = (cx, cy, r, max, value, label, redFrom = -1) => {
      const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
      // дуга
      ctx.beginPath();
      ctx.arc(cx, cy, r, a0, a1);
      ctx.strokeStyle = '#3a3f47';
      ctx.lineWidth = 10;
      ctx.stroke();
      if (redFrom > 0) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, lerp(a0, a1, redFrom), a1);
        ctx.strokeStyle = '#7a2018';
        ctx.stroke();
      }
      // риски
      for (let i = 0; i <= 8; i++) {
        const a = lerp(a0, a1, i / 8);
        const r1 = r - 14, r2 = r - 24;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        ctx.lineTo(cx + Math.cos(a) * r2, cy + Math.sin(a) * r2);
        ctx.strokeStyle = '#cfd6de';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      // стрелка
      const av = lerp(a0, a1, clamp(value / max, 0, 1));
      ctx.beginPath();
      ctx.moveTo(cx - Math.cos(av) * 10, cy - Math.sin(av) * 10);
      ctx.lineTo(cx + Math.cos(av) * (r - 16), cy + Math.sin(av) * (r - 16));
      ctx.strokeStyle = '#ffb454';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#ffb454';
      ctx.fill();
      ctx.fillStyle = '#8fa0b4';
      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(label, cx, cy + r * 0.55);
    };

    const kmh = v.speed * 3.6;
    drawDial(130, 128, 95, 180, kmh, 'км/ч');
    drawDial(382, 128, 95, 6, v.rpm / 1000, 'x1000 об', 4.7);

    // топливо/температура маленькие
    ctx.fillStyle = '#8fa0b4';
    ctx.font = '15px sans-serif';
    ctx.textAlign = 'left';
    const gear = v.inReverse ? 'R' : String(v.gear + 1);
    ctx.fillText(`Передача ${v.autoMode ? 'авто' : 'ручн.'}: ${gear}`, 30, 235);
    ctx.textAlign = 'right';
    ctx.fillText(v.lowRange ? 'Пониженный' : '', 480, 235);
    // индикаторы
    ctx.textAlign = 'center';
    if (v.assistMode !== 'off') {
      ctx.fillStyle = v._escActive ? '#ffb454' : '#3d4650';
      ctx.fillText('ESC', 256, 40);
    }
    if (v.sink > 0.5) {
      ctx.fillStyle = '#ff7040';
      ctx.fillText('СНЕГ!', 256, 70);
    }
  }
}
