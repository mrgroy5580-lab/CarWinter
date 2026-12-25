// ============================================================================
// Миникарта (клавиша M): кольцевая дорога, мост, деревня и машина.
// Карта повёрнута по курсу машины: вперёд — вверх экрана.
// ============================================================================

const SIZE = 210;          // px
const RANGE = 170;         // видимый радиус, м

export class Minimap {
  constructor(road) {
    this.road = road;
    this.visible = false;
    const c = document.createElement('canvas');
    c.width = c.height = SIZE;
    c.id = 'minimap';
    Object.assign(c.style, {
      position: 'fixed', right: '18px', bottom: '18px', width: SIZE + 'px', height: SIZE + 'px',
      borderRadius: '50%', border: '1px solid rgba(190,210,235,0.35)',
      boxShadow: '0 0 18px rgba(0,0,0,0.5)', display: 'none', pointerEvents: 'none', zIndex: '15',
    });
    document.body.appendChild(c);
    this.canvas = c;
    this.ctx = c.getContext('2d');
  }

  toggle() {
    this.visible = !this.visible;
    this.canvas.style.display = this.visible ? 'block' : 'none';
    return this.visible;
  }

  update(vehicle) {
    if (!this.visible) return;
    const ctx = this.ctx, road = this.road, N = road.n;
    const cx = SIZE / 2, cy = SIZE / 2, s = (SIZE / 2) / RANGE;
    const px = vehicle.pos.x, pz = vehicle.pos.z;
    const fx = Math.sin(vehicle.yaw), fz = Math.cos(vehicle.yaw);   // вперёд
    const rx = -fz, rz = fx;                                         // вправо
    const toScreen = (x, z) => {
      const dx = x - px, dz = z - pz;
      return [cx + (dx * rx + dz * rz) * s, cy - (dx * fx + dz * fz) * s];
    };

    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, SIZE / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = 'rgba(10,16,26,0.86)';
    ctx.fillRect(0, 0, SIZE, SIZE);

    // деревня: лёгкая подсветка полосы вдоль дороги
    const [vf, vv] = [0.42, 0.66];
    ctx.strokeStyle = 'rgba(255,200,120,0.12)';
    ctx.lineWidth = 10;
    ctx.beginPath();
    for (let i = Math.floor(vf * N); i <= Math.floor(vv * N); i++) {
      const [x, y] = toScreen(road.x[i % N], road.z[i % N]);
      if (i === Math.floor(vf * N)) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // дорога (кольцо): сплошная линия, поверх — контур
    const drawRing = (color, width) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const [x, y] = toScreen(road.x[i % N], road.z[i % N]);
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    };
    drawRing('rgba(160,180,205,0.85)', 3.2);
    // открытые сегменты (трасса и др.): по цепочке next(), без шва
    ctx.strokeStyle = 'rgba(160,180,205,0.85)';
    ctx.lineWidth = 3.2;
    for (let i = N; i < road.total; i++) {
      const j = road.next(i);
      if (j === i) continue;
      const [x1, y1] = toScreen(road.x[i], road.z[i]);
      const [x2, y2] = toScreen(road.x[j], road.z[j]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    // мост
    if (road.bridge) {
      ctx.strokeStyle = 'rgba(230,170,90,0.95)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      const { i0, i1 } = road.bridge;
      for (let k = i0; k <= i1; k++) {
        const [x, y] = toScreen(road.x[k % N], road.z[k % N]);
        if (k === i0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // машина в центре, стрелка вперёд
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = '#ffd36b';
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(5.5, 6);
    ctx.lineTo(0, 3.5);
    ctx.lineTo(-5.5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // подпись
    ctx.fillStyle = 'rgba(200,215,235,0.8)';
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillText('КАРТА · M', 12, 18);
  }
}
