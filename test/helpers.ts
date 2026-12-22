import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { git } from '../src/git.ts';

export type Files = Record<string, string | null>;

/** Runs one of our entry points the way a user would. */
export function run(script: string, args: string[], env: Record<string, string> = {}) {
  const path = fileURLToPath(new URL(`../src/${script}`, import.meta.url));
  return new Promise<{ code: number; out: string; err: string }>((resolve) =>
    execFile(process.execPath, [path, ...args], { env: { ...process.env, ...env } }, (e, out, err) =>
      resolve({ code: e ? Number(e.code) : 0, out, err })));
}

/** Builds a repo in one go with fast-import, so no user config or working tree is involved. */
export async function makeRepo(dir: string, name: string, commits: Files[]): Promise<string> {
  const repo = join(dir, name);
  await mkdir(dirname(repo), { recursive: true });
  await git(dir, ['init', '--quiet', '-b', 'main', repo]);
  if (!commits.length) return repo;
  let stream = '';
  commits.forEach((files, i) => {
    stream += `commit refs/heads/main\ncommitter T <t@example.com> ${1.6e9 + i * 86400 * 20} +0000\ndata 1\nx\n`;
    for (const [path, body] of Object.entries(files)) {
      stream += body === null ? `D "${path}"\n` : `M 100644 inline "${path}"\ndata ${Buffer.byteLength(body)}\n${body}\n`;
    }
  });
  stream += `reset refs/tags/v1.0.0\nfrom refs/heads/main\n\n`;
  // Names that are illegal on Windows are still legal in a repo, and we never check files out
  await git(repo, ['-c', 'core.protectNTFS=false', 'fast-import', '--quiet'], stream);
  return repo;
}

/**
 * A small GitHub: git's own HTTP server behind a token check. Without the token nothing is
 * readable, and with `canPush` off it answers pushes with 403, like a read-only workflow token.
 */
export async function serveGit(root: string, token: string) {
  const backend = join((await git('.', ['--exec-path'])).trim(), process.platform === 'win32' ? 'git-http-backend.exe' : 'git-http-backend');
  const expected = `basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`;
  const state = { canPush: true, url: '', close: () => server.close() };
  const server = createServer((req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    const pushing = url.pathname.endsWith('/git-receive-pack') || url.searchParams.get('service') === 'git-receive-pack';
    if (req.headers.authorization !== expected) return void res.writeHead(401, { 'www-authenticate': 'Basic' }).end();
    if (pushing && !state.canPush) return void res.writeHead(403).end();
    const cgi = spawn(backend, {
      env: {
        ...process.env,
        GIT_PROJECT_ROOT: root,
        GIT_HTTP_EXPORT_ALL: '1',
        GIT_PROTOCOL: String(req.headers['git-protocol'] ?? ''),
        REMOTE_USER: 'x-access-token',
        REQUEST_METHOD: req.method,
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        CONTENT_TYPE: req.headers['content-type'] ?? '',
        ...(req.headers['content-length'] ? { CONTENT_LENGTH: req.headers['content-length'] } : {}),
        HTTP_CONTENT_ENCODING: String(req.headers['content-encoding'] ?? ''),
      },
    });
    req.pipe(cgi.stdin);
    cgi.stdin.on('error', () => {});
    const chunks: Buffer[] = [];
    cgi.stdout.on('data', (c: Buffer) => chunks.push(c));
    cgi.on('close', () => {
      const all = Buffer.concat(chunks);
      const split = all.indexOf('\r\n\r\n');
      let status = 200;
      for (const line of all.toString('latin1', 0, split).split('\r\n')) {
        const [key, value] = line.split(/:\s*/, 2);
        if (key.toLowerCase() === 'status') status = parseInt(value);
        else if (key) res.setHeader(key, value);
      }
      res.writeHead(status).end(all.subarray(split + 4));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return state;
}

export function checkSvg(svg: string): void {
  assert.match(svg, /^<svg xmlns=/);
  assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
  assert.doesNotMatch(svg, /<script|href=/); // GitHub serves images in a sandbox: nothing external
  // Every looping animation must have the same number of steps, or the film drifts apart.
  const steps = [...svg.matchAll(/attributeName="(d|fill-opacity|opacity|transform)"[^>]* values="([^"]+)"/g)].map((m) => m[2].split(';').length);
  assert.ok(steps.length > 0);
  assert.equal(new Set(steps).size, 1);
  const open = [...svg.matchAll(/<([a-zA-Z]+)[^>]*?(\/?)>/g)].filter((m) => !m[2]).length;
  assert.equal(open, [...svg.matchAll(/<\/[a-zA-Z]+>/g)].length);
}
