import { buildCells } from './cells.ts';
import { findBinaries, readBlobSizes, readHistory, readName, readSnapshots, readTags, type Snapshot } from './git.ts';
import { isSource, languageOf } from './languages.ts';
import type { Film } from './render.ts';
import { buildTimeline, pickReleases } from './timeline.ts';

export interface Options {
  frames: number;
  cells: number;
  seconds: number;
  name?: string;
}

export const DEFAULTS = { frames: 60, cells: 240, seconds: 16 };

const LIMITS = { frames: [2, 400], cells: [1, 2000], seconds: [2, 120] } as const;

/** Turns text from flags or action inputs into options. `flag` says how the user spelled a key. */
export function parseOptions(raw: Partial<Record<keyof Options, string>>, flag: (key: string) => string): Options {
  const read = (key: keyof typeof LIMITS) => {
    const text = raw[key]?.trim();
    const n = text ? Number(text) : DEFAULTS[key];
    const [min, max] = LIMITS[key];
    if (!Number.isFinite(n) || n < min || n > max) throw new Error(`${flag(key)} must be between ${min} and ${max}`);
    return key === 'seconds' ? n : Math.round(n);
  };
  return { frames: read('frames'), cells: read('cells'), seconds: read('seconds'), name: raw.name?.trim() || undefined };
}

/** Extensions catch most binaries. For the ones we don't recognise, look inside the latest version. */
async function dropBinaries(repo: string, snapshots: Snapshot[], sizes: Map<string, number>): Promise<void> {
  const unique = new Set(snapshots);
  const latest = new Map<string, string>();
  for (const snap of unique) {
    for (const [path, oid] of snap) if (sizes.get(oid)! > 4096 && languageOf(path) === 'Other') latest.set(path, oid);
  }
  const huge = (oid: string) => sizes.get(oid)! > 5e6; // nobody typed this
  const binaries = await findBinaries(repo, [...new Set(latest.values())].filter((oid) => !huge(oid)));
  for (const [path, oid] of latest) {
    if (huge(oid) || binaries.has(oid)) for (const snap of unique) snap.delete(path);
  }
}

export async function buildFilm(repo: string, options: Options): Promise<Film> {
  const [history, tags, name] = await Promise.all([
    readHistory(repo),
    readTags(repo),
    options.name ?? readName(repo),
  ]);
  const timeline = buildTimeline(history, options.frames);
  const snapshots = await readSnapshots(repo, timeline.frames.map((f) => f.oid), isSource);
  const sizes = await readBlobSizes(repo, snapshots);
  await dropBinaries(repo, snapshots, sizes);
  const { root, cells } = buildCells(snapshots, sizes, options.cells);
  if (!root.sizes.some((s) => s > 0)) throw new Error('no source files found in this history');
  const first = timeline.frames[0].time;
  const last = timeline.frames[timeline.frames.length - 1].time;
  return {
    name,
    root,
    cells,
    timeline,
    fileCounts: snapshots.map((s) => s.size),
    releases: pickReleases(tags, first, last),
    seconds: options.seconds,
  };
}
