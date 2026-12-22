import type { Cell, Group, Item } from './cells.ts';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A binary slicing tree whose shape and cut directions never change. Each frame only moves
 * the cuts, so tiles slide and resize but never trade places.
 */
type Plan =
  | { cell: Cell; group?: undefined; a?: undefined }
  | { group: Group; body: Plan; cell?: undefined; a?: undefined }
  | { a: Plan; b: Plan; wide: boolean; aSizes: Float64Array; bSizes: Float64Array; cell?: undefined; group?: undefined };

export interface Layout {
  cells: Map<Cell, Rect[]>;
  groups: Map<Group, Rect[]>;
}

/**
 * Inside a frame, area is exactly proportional to bytes. Between frames the whole map grows
 * more gently than that (0.5 would be exact), or a young project would be a speck.
 */
const GROWTH = 0.35;

export function layoutFilm(root: Group, area: Rect, padded: Set<Group>, pad: number): Layout {
  const F = root.sizes.length;
  const plan = planItem(root, Array(F).fill(area));
  const peak = Math.max(1, ...root.sizes);
  const cells = new Map<Cell, Rect[]>();
  const groups = new Map<Group, Rect[]>();

  const place = (p: Plan, r: Rect, f: number): void => {
    if (p.cell) push(cells, p.cell, r);
    else if (p.group) {
      push(groups, p.group, r);
      place(p.body, padded.has(p.group) ? inset(r, pad) : r, f);
    } else {
      const total = p.aSizes[f] + p.bSizes[f];
      const share = total > 0 ? p.aSizes[f] / total : 0.5;
      const [ra, rb] = cut(r, p.wide, share);
      place(p.a, ra, f);
      place(p.b, rb, f);
    }
  };
  for (let f = 0; f < F; f++) {
    const s = Math.pow(root.sizes[f] / peak, GROWTH);
    const w = area.w * s;
    const h = area.h * s;
    place(plan, { x: area.x + (area.w - w) / 2, y: area.y + (area.h - h) / 2, w, h }, f);
  }
  return { cells, groups };
}

/** `rects` holds the room available in every frame, so cuts are chosen for the whole film. */
function planItem(item: Item, rects: Rect[]): Plan {
  if (item.kind === 'cell') return { cell: item };
  const sorted = [...item.children].sort((a, b) => b.weight - a.weight);
  return { group: item, body: planList(sorted, rects) };
}

function planList(items: Item[], rects: Rect[]): Plan {
  if (items.length === 1) return planItem(items[0], rects);
  const total = sum(items);
  // Put the cut where the two halves are closest to equal weight.
  let at = 1;
  let acc = items[0].weight;
  while (at < items.length - 1 && Math.abs(acc + items[at].weight - total / 2) < Math.abs(acc - total / 2)) acc += items[at++].weight;
  const left = items.slice(0, at);
  const right = items.slice(at);
  const aSizes = addSizes(left);
  const bSizes = addSizes(right);
  const tryCut = (wide: boolean) => {
    const as: Rect[] = [];
    const bs: Rect[] = [];
    let cost = 0;
    rects.forEach((r, f) => {
      const size = aSizes[f] + bSizes[f];
      const [ra, rb] = cut(r, wide, size > 0 ? aSizes[f] / size : 0.5);
      as.push(ra);
      bs.push(rb);
      // Share of the map, so that a young project's frames count as much as a mature one's
      const map = r.w * r.h;
      if (size > 0 && map > 0) cost += (map * (aSizes[f] * stretch(ra) + bSizes[f] * stretch(rb))) / size;
    });
    return { wide, as, bs, cost };
  };
  const across = tryCut(true);
  const down = tryCut(false);
  const best = across.cost <= down.cost ? across : down;
  return { a: planList(left, best.as), b: planList(right, best.bs), wide: best.wide, aSizes, bSizes };
}

/** 0 for a square, growing as a rectangle turns into a sliver. */
function stretch(r: Rect): number {
  return r.w > 0 && r.h > 0 ? Math.log(r.w / r.h) ** 2 : 0;
}

function cut(r: Rect, wide: boolean, share: number): [Rect, Rect] {
  if (wide) {
    const w = r.w * share;
    return [{ x: r.x, y: r.y, w, h: r.h }, { x: r.x + w, y: r.y, w: r.w - w, h: r.h }];
  }
  const h = r.h * share;
  return [{ x: r.x, y: r.y, w: r.w, h }, { x: r.x, y: r.y + h, w: r.w, h: r.h - h }];
}

function inset(r: Rect, pad: number): Rect {
  const px = Math.min(pad, r.w / 4);
  const py = Math.min(pad, r.h / 4);
  return { x: r.x + px, y: r.y + py, w: r.w - 2 * px, h: r.h - 2 * py };
}

/** The directories worth naming: open up the largest until there are enough of them. */
export function pickRegions(root: Group, max: number): Group[] {
  let regions = root.children.filter((c): c is Group => c.kind === 'group');
  for (;;) {
    const biggest = [...regions].sort((a, b) => b.weight - a.weight)[0];
    if (!biggest || biggest.weight < root.weight * 0.3) break;
    const inner = biggest.children.filter((c): c is Group => c.kind === 'group');
    if (inner.length < 2 || regions.length - 1 + inner.length > max) break;
    regions = regions.filter((r) => r !== biggest).concat(inner);
  }
  return regions.sort((a, b) => b.weight - a.weight).slice(0, max);
}

function addSizes(items: Item[]): Float64Array {
  const out = new Float64Array(items[0].sizes.length);
  for (const item of items) for (let f = 0; f < out.length; f++) out[f] += item.sizes[f];
  return out;
}

const sum = (items: Item[]) => items.reduce((n, i) => n + i.weight, 0);

/** Files big enough to be landmarks that no named directory already covers. */
export function pickLandmarks(root: Group, regions: Group[], max: number): Cell[] {
  const named = new Set(regions);
  const found: Cell[] = [];
  const walk = (item: Item): void => {
    if (item.kind === 'cell') {
      if (item.files === 1 && item.weight > root.weight * 0.02) found.push(item);
    } else if (!named.has(item)) item.children.forEach(walk);
  };
  walk(root);
  return found.sort((a, b) => b.weight - a.weight).slice(0, max);
}

function push<K>(map: Map<K, Rect[]>, key: K, r: Rect): void {
  const list = map.get(key);
  if (list) list.push(r);
  else map.set(key, [r]);
}
