import type { Commit, History, Tag } from './git.ts';

export interface Frame {
  oid: string;
  time: number;
  /** Commits reachable from HEAD made up to this moment. */
  commits: number;
}

export interface Timeline {
  frames: Frame[];
  /** Maps a unix time to 0..1 along the film. */
  position: (time: number) => number;
}

/**
 * Film time is half calendar time, half commit count. Pure calendar time wastes the loop on
 * quiet years; pure commit count hides that they were quiet.
 */
export function buildTimeline({ chain, allTimes }: History, wanted: number): Timeline {
  const n = chain.length;
  const t0 = chain[0].time;
  const span = Math.max(1, chain[n - 1].time - t0);
  const at = (i: number) => (n === 1 ? 1 : 0.5 * (i / (n - 1)) + 0.5 * ((chain[i].time - t0) / span));

  const count = Math.max(2, Math.min(wanted, n));
  const frames: Frame[] = [];
  let i = 0;
  for (let f = 0; f < count; f++) {
    const u = f / (count - 1);
    while (i + 1 < n && at(i + 1) <= u + 1e-9) i++;
    frames.push({ oid: chain[i].oid, time: chain[i].time, commits: upperBound(allTimes, chain[i].time) });
  }
  frames[count - 1].commits = allTimes.length;

  const position = (time: number) => {
    if (time <= t0) return 0;
    if (time >= t0 + span) return 1;
    const idx = lastAtOrBefore(chain, time);
    return 0.5 * (idx / Math.max(1, n - 1)) + 0.5 * ((time - t0) / span);
  };
  return { frames, position };
}

export interface Release {
  label: string;
  time: number;
  major: boolean;
}

/** Every x.y.0 release that moved the project forward. Backports to older lines are skipped. */
export function pickReleases(tags: Tag[], from: number, to: number): Release[] {
  // Tags come in families: v1.2.0, go1.2, some-package@1.2.0. Numbers only compare within one,
  // so follow the family with the most releases.
  const families = new Map<string, { major: number; minor: number; time: number }[]>();
  for (const { name, time } of tags) {
    const m = name.match(/^(|.*[^\d.])(\d{1,4})\.(\d+)(?:\.0)?$/); // 2024.1 is a version, 20240131.1 is a date
    if (!m || time < from || time > to) continue;
    const family = m[1].replace(/v$/i, '');
    if (!families.has(family)) families.set(family, []);
    families.get(family)!.push({ major: Number(m[2]), minor: Number(m[3]), time });
  }
  const main = [...families.values()].sort((a, b) => b.length - a.length)[0] ?? [];
  const out: Release[] = [];
  let newest = -1;
  for (const { major, minor, time } of main.sort((a, b) => a.time - b.time)) {
    const version = major * 1e6 + minor;
    if (version <= newest) continue;
    newest = version;
    const isMajor = minor === 0 && major > 0;
    out.push({ label: isMajor ? `v${major}` : `v${major}.${minor}`, time, major: isMajor });
  }
  return out;
}

function upperBound(sorted: Float64Array, value: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function lastAtOrBefore(chain: Commit[], time: number): number {
  let lo = 0;
  let hi = chain.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (chain[mid].time <= time) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo - 1);
}
