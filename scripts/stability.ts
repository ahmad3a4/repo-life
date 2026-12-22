// node scripts/stability.ts <repo>
// Compares the fixed-structure layout with a squarified treemap recomputed for every frame.
import type { Cell, Group, Item } from '../src/cells.ts';
import { buildFilm, DEFAULTS } from '../src/film.ts';
import { layoutFilm, type Rect } from '../src/layout.ts';

const AREA: Rect = { x: 0, y: 0, w: 1136, h: 440 };
const film = await buildFilm(process.argv[2], DEFAULTS);
const F = film.root.sizes.length;

const fixed = layoutFilm(film.root, AREA, new Set(), 0).cells;
const fresh = new Map<Cell, Rect[]>(film.cells.map((c) => [c, []]));
const peak = Math.max(...film.root.sizes);
for (let f = 0; f < F; f++) {
  const s = Math.pow(film.root.sizes[f] / peak, 0.35); // same growth as the real layout
  squarifyGroup(film.root, { x: (AREA.w * (1 - s)) / 2, y: (AREA.h * (1 - s)) / 2, w: AREA.w * s, h: AREA.h * s }, f);
}

console.log(`${film.name}: ${film.cells.length} tiles, ${F} frames`);
report('fixed structure', fixed);
report('squarified     ', fresh);

function report(name: string, layout: Map<Cell, Rect[]>): void {
  const moves: number[] = [];
  const aspects: number[] = [];
  for (const [cell, rects] of layout) {
    for (let f = 0; f < F; f++) {
      const r = rects[f];
      if (!(cell.sizes[f] > 0) || r.w * r.h < 16) continue;
      aspects.push(Math.max(r.w / r.h, r.h / r.w));
      const p = rects[f - 1];
      if (f === 0 || !(cell.sizes[f - 1] > 0)) continue;
      moves.push(Math.hypot(r.x + r.w / 2 - p.x - p.w / 2, r.y + r.h / 2 - p.y - p.h / 2));
    }
  }
  moves.sort((a, b) => a - b);
  aspects.sort((a, b) => a - b);
  const q = (list: number[], p: number) => list[Math.floor((list.length - 1) * p)].toFixed(1);
  const jumps = (100 * moves.filter((m) => m > 100).length) / moves.length;
  console.log(`  ${name}  move/frame median ${q(moves, 0.5)}px p95 ${q(moves, 0.95)}px, jumps >100px ${jumps.toFixed(2)}%, aspect median ${q(aspects, 0.5)} p90 ${q(aspects, 0.9)}`);
}

function squarifyGroup(item: Item, r: Rect, f: number): void {
  if (item.kind === 'cell') return void fresh.get(item)!.push(r);
  squarify([...(item as Group).children].sort((a, b) => b.sizes[f] - a.sizes[f]), r, f);
}

function squarify(items: Item[], r: Rect, f: number): void {
  const total = items.reduce((n, i) => n + i.sizes[f], 0);
  if (total <= 0) return items.forEach((i) => squarifyGroup(i, { x: r.x, y: r.y, w: 0, h: 0 }, f));
  const scale = (r.w * r.h) / total;
  const short = Math.min(r.w, r.h);
  const worst = (n: number, sum: number) => {
    const side = (sum * scale) / short;
    let bad = 0;
    for (let i = 0; i < n; i++) {
      const other = (items[i].sizes[f] * scale) / side;
      if (other > 0) bad = Math.max(bad, side / other, other / side);
    }
    return bad;
  };
  let n = 1;
  let sum = items[0].sizes[f];
  while (n < items.length && worst(n + 1, sum + items[n].sizes[f]) <= worst(n, sum)) sum += items[n++].sizes[f];
  const side = (sum * scale) / short;
  let at = 0;
  for (const item of items.slice(0, n)) {
    const len = (item.sizes[f] * scale) / side;
    squarifyGroup(item, r.w >= r.h ? { x: r.x, y: r.y + at, w: side, h: len } : { x: r.x + at, y: r.y, w: len, h: side }, f);
    at += len;
  }
  if (n < items.length) squarify(items.slice(n), r.w >= r.h ? { x: r.x + side, y: r.y, w: Math.max(0, r.w - side), h: r.h } : { x: r.x, y: r.y + side, w: r.w, h: Math.max(0, r.h - side) }, f);
}
