import { spawn } from 'node:child_process';

export interface Commit {
  oid: string;
  time: number;
}

export interface History {
  /** First-parent chain, oldest first, with non-decreasing times. */
  chain: Commit[];
  /** Commit times of every reachable commit, sorted ascending. */
  allTimes: Float64Array;
}

export interface Tag {
  name: string;
  time: number;
}

/** path -> blob oid */
export type Snapshot = Map<string, string>;

export const git = async (repo: string, args: string[], input?: string): Promise<string> =>
  (await gitRaw(repo, args, input)).toString('utf8');

function gitRaw(repo: string, args: string[], input?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn('git', ['-C', repo, ...args], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const out: Buffer[] = [];
    let err = '';
    child.stdout.on('data', (c: Buffer) => out.push(c));
    child.stderr.on('data', (c: Buffer) => (err += c));
    child.on('error', (e: NodeJS.ErrnoException) =>
      reject(e.code === 'ENOENT' ? new Error('git was not found on your PATH') : e));
    child.on('close', (code) =>
      code === 0
        ? resolve(Buffer.concat(out))
        : reject(new Error(`git ${args.find((a, i) => a !== '-c' && args[i - 1] !== '-c')} failed: ${err.trim() || `exit code ${code}`}`)));
    child.stdin.on('error', () => {}); // git may exit before reading everything; 'close' reports it
    child.stdin.end(input ?? '');
  });
}

/**
 * A private clone with the default branch's full history, plus every tag. Releases are often
 * tagged on other branches; only their dates matter, so those commits come without files.
 * Resolves to a warning when the tags could not be had.
 */
export async function cloneHistory(url: string, dir: string): Promise<string | undefined> {
  await git('.', ['clone', '--quiet', '--bare', '--single-branch', url, dir]);
  return git(dir, ['fetch', '--quiet', '--no-tags', '--filter=tree:0', 'origin', '+refs/tags/*:refs/tags/*']).then(
    () => undefined,
    (e: Error) => `Some releases may be missing from the timeline: ${e.message}`,
  );
}

export async function readHistory(repo: string): Promise<History> {
  const text = await git(repo, ['log', '--format=%H %ct %P', 'HEAD']);
  const byOid = new Map<string, { time: number; parent: string }>();
  const times: number[] = [];
  let head = '';
  for (const line of text.split('\n')) {
    if (!line) continue;
    const [oid, ct, parent = ''] = line.split(' ');
    head ||= oid;
    byOid.set(oid, { time: Number(ct), parent });
    times.push(Number(ct));
  }
  const chain: Commit[] = [];
  for (let oid = head; oid; ) {
    const c = byOid.get(oid);
    if (!c) break; // shallow clone boundary
    chain.push({ oid, time: c.time });
    oid = c.parent;
  }
  chain.reverse();
  repairDates(chain);
  return { chain, allTimes: Float64Array.from(times).sort() };
}

/** Clocks lie, and so do people. Makes the chain move forwards, within a believable span. */
export function repairDates(chain: Commit[]): void {
  const last = chain[chain.length - 1].time;
  let prev = -Infinity;
  for (const c of chain) prev = c.time = Math.max(prev, Math.min(c.time, last));
  // A few opening commits more than ten years before the rest are backdated, or might as well
  // be: golang/go opens with one from 1972. Start the film where the work starts.
  const opening = Math.min(chain.length - 1, Math.max(5, Math.floor(chain.length / 100)));
  let start = 0;
  for (let i = 0; i < opening; i++) if (chain[i + 1].time - chain[i].time > 10 * 365.25 * 86400) start = i + 1;
  for (let i = 0; i < start; i++) chain[i].time = chain[start].time;
}

export async function readSnapshots(repo: string, oids: string[], keep: (path: string) => boolean): Promise<Snapshot[]> {
  const unique = [...new Set(oids)];
  const parsed = await mapLimit(unique, 8, async (oid) => {
    const snap: Snapshot = new Map();
    for (const entry of (await git(repo, ['ls-tree', '-r', '-z', '--full-tree', oid])).split('\0')) {
      if (!entry.startsWith('100')) continue; // regular files only: no symlinks or submodules
      const tab = entry.indexOf('\t');
      const path = entry.slice(tab + 1);
      if (keep(path)) snap.set(path, entry.slice(12, tab));
    }
    return snap;
  });
  const byOid = new Map(unique.map((oid, i) => [oid, parsed[i]]));
  return oids.map((oid) => byOid.get(oid)!);
}

export async function readBlobSizes(repo: string, snapshots: Snapshot[]): Promise<Map<string, number>> {
  const oids = new Set<string>();
  for (const s of new Set(snapshots)) for (const oid of s.values()) oids.add(oid);
  const list = [...oids];
  const shard = Math.max(2000, Math.ceil(list.length / 6));
  const shards: string[][] = [];
  for (let i = 0; i < list.length; i += shard) shards.push(list.slice(i, i + shard));
  const sizes = new Map<string, number>();
  await Promise.all(shards.map(async (part) => {
    const text = await git(repo, ['cat-file', '--buffer', '--batch-check=%(objectsize)'], part.join('\n') + '\n');
    const lines = text.split('\n');
    part.forEach((oid, i) => sizes.set(oid, Number(lines[i]) || 0));
  }));
  return sizes;
}

/** Git's own test for a binary file: a NUL byte near the start. */
export async function findBinaries(repo: string, oids: string[]): Promise<Set<string>> {
  const binaries = new Set<string>();
  if (!oids.length) return binaries;
  const out = await gitRaw(repo, ['cat-file', '--buffer', '--batch'], oids.join('\n') + '\n');
  let at = 0;
  for (const oid of oids) {
    const eol = out.indexOf(10, at);
    const [, type, size] = out.toString('latin1', at, eol).split(' ');
    at = eol + 1;
    if (type === 'missing') continue;
    if (out.subarray(at, at + Math.min(8000, Number(size))).includes(0)) binaries.add(oid);
    at += Number(size) + 1;
  }
  return binaries;
}

export async function readTags(repo: string): Promise<Tag[]> {
  const text = await git(repo, ['for-each-ref', '--format=%(refname:strip=2)%09%(creatordate:unix)', 'refs/tags']);
  return text.split('\n').filter(Boolean).map((l) => {
    const [name, time] = l.split('\t');
    return { name, time: Number(time) };
  }).filter((t) => t.time > 0);
}

export async function readName(repo: string): Promise<string> {
  const url = (await git(repo, ['config', '--get', 'remote.origin.url']).catch(() => '')).trim();
  const m = url.match(/([^/:]+\/[^/]+?)(?:\.git)?\/?$/);
  if (m) return m[1];
  const dir = (await git(repo, ['rev-parse', '--absolute-git-dir'])).trim().replace(/\/\.git$/, '');
  return dir.split('/').pop() || 'repository';
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}
