import type { Snapshot } from './git.ts';
import { languageOf } from './languages.ts';

/** A tile of the map: one file, or a bundle of small neighbours from the same directory. */
export interface Cell {
  kind: 'cell';
  path: string;
  files: number;
  weight: number;
  sizes: Float64Array;
  /** Share of the tile's bytes (0..1) whose content changed since the previous frame. */
  changed: Float64Array;
  language: string;
}

export interface Group {
  kind: 'group';
  path: string;
  weight: number;
  sizes: Float64Array;
  children: (Group | Cell)[];
}

export type Item = Group | Cell;

interface Dir {
  path: string;
  dirs: Map<string, Dir>;
  files: FileLife[];
  sizes: Float64Array;
  weight: number;
}

interface FileLife {
  path: string;
  sizes: Float64Array;
  changedBytes: Float64Array;
  weight: number;
}

export function buildCells(snapshots: Snapshot[], blobSizes: Map<string, number>, budget: number): { root: Group; cells: Cell[] } {
  const F = snapshots.length;
  const root = makeDir('', F);
  const lives = new Map<string, FileLife>();

  for (let f = 0; f < F; f++) {
    const prev = f > 0 ? snapshots[f - 1] : undefined;
    for (const [path, oid] of snapshots[f]) {
      let life = lives.get(path);
      if (!life) {
        life = { path, sizes: new Float64Array(F), changedBytes: new Float64Array(F), weight: 0 };
        lives.set(path, life);
        dirFor(root, path, F).files.push(life);
      }
      const size = blobSizes.get(oid) ?? 0;
      life.sizes[f] = size;
      if (prev?.get(path) !== oid) life.changedBytes[f] = size;
    }
  }
  sumUp(root);

  // The smallest threshold that still fits the tile budget gives the most detail we can afford.
  let lo = 0;
  let hi = Math.max(1, root.weight);
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (countCells(split(root, mid)) > budget) lo = mid;
    else hi = mid;
  }
  const tree = split(root, hi);
  const group: Group = tree.kind === 'group'
    ? tree
    : { kind: 'group', path: '', weight: tree.weight, sizes: tree.sizes, children: [tree] };
  const cells: Cell[] = [];
  const collect = (item: Item) => (item.kind === 'cell' ? cells.push(item) : item.children.forEach(collect));
  collect(group);
  return { root: group, cells };
}

function split(dir: Dir, threshold: number): Item {
  if (dir.weight <= threshold) return toCell(dir.path, allFiles(dir));
  const children: Item[] = [];
  let small: FileLife[] = [];
  let smallWeight = 0;
  const flush = () => {
    if (small.length) children.push(toCell(small.length === 1 ? small[0].path : `${dir.path}/…`, small));
    small = [];
    smallWeight = 0;
  };
  const addSmall = (files: FileLife[], weight: number) => {
    if (smallWeight + weight > threshold) flush();
    small.push(...files);
    smallWeight += weight;
  };
  for (const d of [...dir.dirs.values()].sort(byPath)) {
    if (d.weight > threshold) children.push(split(d, threshold));
    else addSmall(allFiles(d), d.weight);
  }
  for (const f of dir.files.sort(byPath)) {
    if (f.weight > threshold) children.push(toCell(f.path, [f]));
    else addSmall([f], f.weight);
  }
  flush();
  if (children.length === 1) return children[0];
  return { kind: 'group', path: dir.path, weight: dir.weight, sizes: dir.sizes, children };
}

function toCell(path: string, files: FileLife[]): Cell {
  const F = files[0]?.sizes.length ?? 0;
  const sizes = new Float64Array(F);
  const changed = new Float64Array(F);
  const byLanguage = new Map<string, number>();
  let weight = 0;
  for (const file of files) {
    for (let f = 0; f < F; f++) {
      sizes[f] += file.sizes[f];
      changed[f] += file.changedBytes[f];
    }
    weight += file.weight;
    const lang = languageOf(file.path);
    byLanguage.set(lang, (byLanguage.get(lang) ?? 0) + file.weight);
  }
  for (let f = 0; f < F; f++) changed[f] = sizes[f] > 0 ? changed[f] / sizes[f] : 0;
  const language = [...byLanguage].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Other';
  return { kind: 'cell', path, files: files.length, weight, sizes, changed, language };
}

/** How much room something deserves in the fixed structure: its average size, nudged by its peak. */
function weigh(sizes: Float64Array): number {
  let sum = 0;
  let peak = 0;
  for (const s of sizes) {
    sum += s;
    if (s > peak) peak = s;
  }
  return 0.5 * (sum / sizes.length) + 0.5 * peak;
}

function sumUp(dir: Dir): void {
  for (const file of dir.files) {
    file.weight = weigh(file.sizes);
    dir.weight += file.weight;
    for (let f = 0; f < dir.sizes.length; f++) dir.sizes[f] += file.sizes[f];
  }
  for (const child of dir.dirs.values()) {
    sumUp(child);
    dir.weight += child.weight;
    for (let f = 0; f < dir.sizes.length; f++) dir.sizes[f] += child.sizes[f];
  }
}

function makeDir(path: string, F: number): Dir {
  return { path, dirs: new Map(), files: [], sizes: new Float64Array(F), weight: 0 };
}

function dirFor(root: Dir, filePath: string, F: number): Dir {
  let dir = root;
  for (let start = 0, slash; (slash = filePath.indexOf('/', start)) !== -1; start = slash + 1) {
    const name = filePath.slice(start, slash);
    let next = dir.dirs.get(name);
    if (!next) dir.dirs.set(name, (next = makeDir(filePath.slice(0, slash), F)));
    dir = next;
  }
  return dir;
}

function allFiles(dir: Dir): FileLife[] {
  const out = [...dir.files];
  for (const d of dir.dirs.values()) for (const f of allFiles(d)) out.push(f);
  return out;
}

const countCells = (item: Item): number => (item.kind === 'cell' ? 1 : item.children.reduce((n, c) => n + countCells(c), 0));
const byPath = (a: { path: string }, b: { path: string }) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
