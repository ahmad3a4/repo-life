import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { DEFAULTS } from '../src/film.ts';
import { git } from '../src/git.ts';
import { publish } from '../src/publish.ts';
import { checkSvg, makeRepo, run, serveGit, type Files } from './helpers.ts';

let dir: string;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'repo-life-action-'));
});
after(() => rm(dir, { recursive: true, force: true }));

const HISTORY: Files[] = [{ 'src/a.ts': 'a'.repeat(900) }, { 'src/b.ts': 'b'.repeat(1500) }, { 'src/a.ts': 'c'.repeat(1200) }];
const TOKEN = 'ghs_notARealToken';

/** Stands in for GitHub: a folder of repos served over file://, plus the runner's environment. */
async function setUp(name: string, commits = HISTORY) {
  const remote = await makeRepo(dir, `server/octo/${name}`, commits);
  const temp = join(dir, `runner-${name}`);
  await mkdir(temp);
  const env = {
    GITHUB_SERVER_URL: pathToFileURL(join(dir, 'server')).href,
    GITHUB_REPOSITORY: `octo/${name}`,
    GITHUB_ACTION_REPOSITORY: 'someone/repo-life',
    GITHUB_OUTPUT: join(temp, 'output'),
    GITHUB_STEP_SUMMARY: join(temp, 'summary'),
    RUNNER_TEMP: temp,
    INPUT_TOKEN: TOKEN,
  };
  const act = (inputs: Record<string, string> = {}) => run('action.ts', [], { ...env, ...inputs });
  const outputs = async () => {
    const lines = (await readFile(env.GITHUB_OUTPUT, 'utf8')).trim().split('\n').slice(-3);
    return Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  };
  return { remote, temp, env, act, outputs };
}

const count = async (repo: string, ref: string) => Number(await git(repo, ['rev-list', '--count', ref]));

// Every test has its own remote, so they can share the clock.
describe('action', { concurrency: 4 }, () => {
test('publishes, skips when nothing changed, and never piles up history', async () => {
  const { remote, temp, env, act, outputs } = await setUp('happy');
  const main = await git(remote, ['rev-parse', 'main']);

  const first = await act();
  assert.equal(first.code, 0, first.out + first.err);
  const svg = await git(remote, ['show', 'repo-life:repo-life.svg']);
  checkSvg(svg);
  assert.ok(svg.includes('octo/happy'));
  assert.equal((await git(remote, ['ls-tree', '--name-only', 'repo-life'])).trim(), 'repo-life.svg');
  assert.equal((await outputs()).changed, 'true');
  assert.equal(await readFile((await outputs()).file, 'utf8'), svg);
  const url = `${env.GITHUB_SERVER_URL}/octo/happy/raw/repo-life/repo-life.svg`;
  assert.ok((await readFile(env.GITHUB_STEP_SUMMARY, 'utf8')).includes(`](${url})](${env.GITHUB_SERVER_URL}/someone/repo-life)`));

  const tip = await git(remote, ['rev-parse', 'repo-life']);
  const second = await act();
  assert.equal(second.code, 0, second.out);
  assert.equal((await outputs()).changed, 'false');
  assert.equal(await git(remote, ['rev-parse', 'repo-life']), tip);

  const third = await act({ INPUT_SECONDS: '9' });
  assert.equal(third.code, 0, third.out);
  assert.equal((await outputs()).changed, 'true');
  assert.ok((await git(remote, ['show', 'repo-life:repo-life.svg'])).includes('dur="9s"'));
  assert.equal(await count(remote, 'repo-life'), 1);

  assert.equal(await git(remote, ['rev-parse', 'main']), main, 'main is untouched');
  assert.ok((await readdir(temp, { recursive: true })).every((f) => !/clone/.test(f)), 'clones are cleaned up');
});

test('refuses to overwrite branches it did not create', async () => {
  const { remote, act } = await setUp('guarded');
  await git(remote, ['branch', 'gh-pages', 'main~1']); // has history
  await git(remote, ['branch', 'one-commit', 'main~2']); // a lone root commit, but not ours
  await Promise.all(['main', 'gh-pages', 'one-commit'].map(async (branch) => {
    const before = await git(remote, ['rev-parse', branch]);
    const { code, out } = await act({ INPUT_BRANCH: branch });
    assert.equal(code, 1);
    assert.match(out, /::error::.*already exists and has other work on it/);
    assert.equal(await git(remote, ['rev-parse', branch]), before, `${branch} is untouched`);
  }));
});

test('refuses our own branch once someone has built on it', async () => {
  const { remote, act } = await setUp('built-on');
  assert.equal((await act()).code, 0);
  const id = ['-c', 'user.name=T', '-c', 'user.email=t@example.com'];
  const mine = (await git(remote, [...id, 'commit-tree', 'main^{tree}', '-p', 'repo-life', '-m', 'mine\n\nGenerated-by: repo-life'])).trim();
  await git(remote, ['update-ref', 'refs/heads/repo-life', mine]);
  const { code, out } = await act({ INPUT_SECONDS: '9' });
  assert.equal(code, 1);
  assert.match(out, /has other work on it/);
  assert.equal((await git(remote, ['rev-parse', 'repo-life'])).trim(), mine);
});

test('finds releases tagged on other branches', async () => {
  const { remote, act } = await setUp('releases');
  const id = ['-c', 'user.name=T', '-c', 'user.email=t@example.com'];
  await git(remote, ['tag', '-d', 'v1.0.0']);
  // Annotated and dated between the first and last commit, on a commit main cannot reach
  const side = `commit refs/heads/release-3\ncommitter T <t@example.com> ${1.6e9 + 86400 * 21} +0000\ndata 1\nx\nfrom refs/heads/main~1\n\n` +
    `tag v3.0.0\nfrom refs/heads/release-3\ntagger T <t@example.com> ${1.6e9 + 86400 * 21} +0000\ndata 1\nx\n`;
  await git(remote, [...id, 'fast-import', '--quiet'], side);
  assert.equal((await act()).code, 0);
  assert.match(await git(remote, ['show', 'repo-life:repo-life.svg']), />v3</);
});

test('a race with another push fails instead of overwriting it', async () => {
  const { remote, env } = await setUp('race');
  const clone = join(dir, 'race-clone');
  await git(dir, ['clone', '--quiet', '--bare', `${env.GITHUB_SERVER_URL}/octo/race`, clone]);
  assert.equal(await publish(clone, 'film', 'a.svg', 'one'), true);
  // Two publishers looked at the same version; only one may win.
  const results = await Promise.allSettled([publish(clone, 'film', 'a.svg', 'two'), (async () => {
    const other = join(dir, 'race-other');
    await git(dir, ['clone', '--quiet', '--bare', `${env.GITHUB_SERVER_URL}/octo/race`, other]);
    return publish(other, 'film', 'a.svg', 'three');
  })()]);
  assert.ok(results.some((r) => r.status === 'fulfilled'));
  assert.equal(await count(remote, 'film'), 1);
  assert.ok(['two', 'three'].includes(await git(remote, ['show', 'film:a.svg'])));
});

test('rejects bad input with a readable error and keeps the token out of the log', async () => {
  const { remote, act } = await setUp('inputs');
  const cases: [Record<string, string>, RegExp][] = [
    [{ INPUT_FILE: '../../evil.svg' }, /file must be a plain name/],
    [{ INPUT_FILE: 'a\tb.svg' }, /file must be a plain name/],
    [{ INPUT_BRANCH: 'no..pe' }, /not a valid branch name/],
    [{ INPUT_FRAMES: 'lots' }, /frames must be between/],
    [{ GITHUB_REPOSITORY: 'octo/missing' }, /git clone failed/],
  ];
  const secret = Buffer.from(`x-access-token:${TOKEN}`).toString('base64');
  await Promise.all(cases.map(async ([inputs, message]) => {
    const { code, out, err } = await act(inputs);
    assert.equal(code, 1);
    assert.match(out, message);
    assert.equal(err, '');
    const log = out.split('\n').filter((l) => !l.startsWith('::add-mask::')).join('\n');
    assert.ok(!log.includes(TOKEN) && !log.includes(secret));
  }));
  assert.equal((await git(remote, ['branch', '--list', '--format=%(refname:short)'])).trim(), 'main');
});

test('signs in over HTTP, and explains a read-only token', async () => {
  const { remote, act } = await setUp('http');
  const server = await serveGit(join(dir, 'server'), TOKEN);
  try {
    const refused = await act({ GITHUB_SERVER_URL: server.url, INPUT_TOKEN: 'wrong' });
    assert.equal(refused.code, 1);
    assert.match(refused.out, /git clone failed/);

    server.canPush = false;
    const readOnly = await act({ GITHUB_SERVER_URL: server.url });
    assert.equal(readOnly.code, 1);
    assert.match(readOnly.out, /GitHub refused the push.*contents: write/);

    server.canPush = true;
    const ok = await act({ GITHUB_SERVER_URL: server.url });
    assert.equal(ok.code, 0, ok.out);
    assert.doesNotMatch(ok.out, /::warning::/);
    checkSvg(await git(remote, ['show', 'repo-life:repo-life.svg']));
  } finally {
    server.close();
  }
});

test('action.yml agrees with the code', async () => {
  const yml = await readFile(new URL('../action.yml', import.meta.url), 'utf8');
  const fallback = (key: string) => yml.match(new RegExp(`\\n  ${key}:\\n    description: .*\\n    default: '?([^'\\n]*)'?\\n`))?.[1];
  assert.equal(fallback('branch'), 'repo-life');
  assert.equal(fallback('file'), 'repo-life.svg');
  for (const [key, value] of Object.entries(DEFAULTS)) assert.equal(fallback(key), String(value), key);
  const main = yml.match(/main: (\S+)/)![1];
  await readFile(new URL(`../${main}`, import.meta.url)); // throws if the entry point has moved
});
});
