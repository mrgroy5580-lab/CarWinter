// ============================================================================
// HUD: стартовое меню, пауза (ESC), скрываемая подсказка управления,
// всплывающие подсказки (гаснут), статусы переключателей.
// ============================================================================

import { CAR_COLORS } from './config.js';

export class Hud {
  constructor(onStart) {
    this.menu = document.getElementById('menu');
    this.hintsEl = document.getElementById('hints');
    this.statusEl = document.getElementById('status');
    this.pauseEl = document.getElementById('pause');
    this.ctrlEl = document.getElementById('ctrlHint');
    this.hintBtn = document.getElementById('hintBtn');
    this.onStart = onStart;
    this.onResume = null;
    this.onRespawn = null;
    this.onQuit = null;
    this.onColor = null;
    this.color = CAR_COLORS[0].hex;

    // свайпы цвета
    const sw = document.getElementById('swatches');
    CAR_COLORS.forEach((c, i) => {
      const el = document.createElement('div');
      el.className = 'swatch' + (i === 0 ? ' active' : '');
      el.style.background = '#' + c.hex.toString(16).padStart(6, '0');
      el.title = c.name;
      el.onclick = () => {
        sw.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
        el.classList.add('active');
        this.color = c.hex;
        this.onColor?.(c.hex);
      };
      sw.appendChild(el);
    });

    document.getElementById('startBtn').onclick = () => {
      this.hideMenu();
      this.onStart?.();
    };
    document.getElementById('resumeBtn').onclick = () => this.onResume?.();
    document.getElementById('respawnBtn').onclick = () => this.onRespawn?.();
    document.getElementById('quitBtn').onclick = () => this.onQuit?.();
    this.hintBtn.onclick = () => this.toggleHint();

    this._hints = [];
    this._status = new Map();
    this.setHintVisible(true);
  }

  hideMenu() { this.menu.classList.add('hidden'); }
  showMenu() { this.menu.classList.remove('hidden'); }

  // ---- пауза ----
  showPause(on) {
    this.pauseEl.classList.toggle('hidden', !on);
    this.hintBtn.classList.toggle('dim', on);
  }

  // ---- подсказка управления (скрывается кнопкой или клавишей H) ----
  setHintVisible(on) {
    this.ctrlEl.classList.toggle('hidden', !on);
    this.hintBtn.textContent = on ? 'Скрыть управление · H' : 'Управление · H';
  }
  toggleHint() { this.setHintVisible(this.ctrlEl.classList.contains('hidden')); }

  // подсказка с авто-скрытием
  hint(text, dur = 6000) {
    const el = document.createElement('div');
    el.className = 'h';
    el.textContent = text;
    this.hintsEl.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    const entry = { el, until: performance.now() + dur };
    this._hints.push(entry);
    // не больше 4 одновременно
    while (this._hints.length > 4) {
      const old = this._hints.shift();
      old.el.remove();
    }
  }

  clearHints() {
    for (const h of this._hints) h.el.remove();
    this._hints = [];
  }

  // статус-строка справа (переключатели), гаснет
  status(key, text, amber = false) {
    let el = this._status.get(key);
    if (!el) {
      el = document.createElement('div');
      if (amber) el.className = 'amber';
      this.statusEl.appendChild(el);
      this._status.set(key, el);
    }
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  update() {
    const now = performance.now();
    for (let i = this._hints.length - 1; i >= 0; i--) {
      const h = this._hints[i];
      if (now > h.until) {
        h.el.classList.remove('show');
        const el = h.el;
        setTimeout(() => el.remove(), 600);
        this._hints.splice(i, 1);
      }
    }
  }
}
