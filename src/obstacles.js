// ============================================================================
// Статические препятствия (стволы деревьев): сетка по ячейкам для быстрого
// поиска рядом с машиной. Препятствие — вертикальный цилиндр (x, z, радиус).
// ============================================================================

export class Obstacles {
  constructor(cell = 12) {
    this.cell = cell;
    this.map = new Map();
    this.count = 0;
  }

  _key(ix, iz) { return ix + ',' + iz; }

  add(x, z, r) {
    const ix = Math.floor(x / this.cell), iz = Math.floor(z / this.cell);
    const k = this._key(ix, iz);
    let arr = this.map.get(k);
    if (!arr) this.map.set(k, (arr = []));
    arr.push({ x, z, r });
    this.count++;
  }

  // все препятствия в квадрате вокруг (x, z) с полуразмером rad → out
  near(x, z, rad, out) {
    out.length = 0;
    const i0 = Math.floor((x - rad) / this.cell), i1 = Math.floor((x + rad) / this.cell);
    const j0 = Math.floor((z - rad) / this.cell), j1 = Math.floor((z + rad) / this.cell);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const arr = this.map.get(this._key(i, j));
        if (arr) for (const o of arr) out.push(o);
      }
    }
    return out;
  }
}
