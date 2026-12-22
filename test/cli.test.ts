import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { checkSvg, makeRepo, run } from './helpers.ts';

let dir: string;
before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'repo-life-cli-'));
});
after(() => rm(dir, { recursive: true, force: true }));

const cli = (...args: string[]) => run('cli.ts', args);

test('films a repo with births, edits, deletions and awkward names', async () => {
  const repo = await makeRepo(dir, 'normal', [
    { 'src/a.ts': 'a'.repeat(900), 'README.md': 'hi' },
    { 'src/a.ts': 'b'.repeat(1500), '<odd> & name.js': 'x'.repeat(4000), 'lib/ünï.py': 'p'.repeat(700) },
    { 'src/a.ts': null, 'blob.unknown': `\0${'z'.repeat(90000)}` },
    { 'lib/c.py': 'c'.repeat(2000) },
  ]);
  const out = join(dir, 'nested/normal.svg');
  const { code, err } = await cli(repo, '-o', out, '--name', 'A & <B>');
  assert.equal(code, 0, err);
  const svg = await readFile(out, 'utf8');
  checkSvg(svg);
  assert.ok(svg.includes('A &amp; &lt;B&gt;'));
  assert.ok(svg.includes('&lt;odd&gt; &amp; name.js'));
  assert.ok(svg.includes('4 files · 7 KB · 4 commits'), 'the binary file is not counted');
});

test('films a repo with a single commit', async () => {
  const repo = await makeRepo(dir, 'single', [{ 'main.go': 'package main' }]);
  const out = join(dir, 'single.svg');
  const { code, err } = await cli(repo, '-o', out);
  assert.equal(code, 0, err);
  checkSvg(await readFile(out, 'utf8'));
});

test('films the whole repo when started in a subfolder', async () => {
  const repo = await makeRepo(dir, 'nested-start', [{ 'src/a.ts': 'a'.repeat(900) }, { 'lib/b.py': 'b'.repeat(900) }]);
  await mkdir(join(repo, 'src'));
  const [top, sub] = [join(dir, 'top.svg'), join(dir, 'sub.svg')];
  const runs = await Promise.all([cli(repo, '-o', top), cli(join(repo, 'src'), '-o', sub)]);
  for (const { code, err } of runs) assert.equal(code, 0, err);
  const svg = await readFile(top, 'utf8');
  assert.ok(svg.includes('2 files'));
  assert.equal(await readFile(sub, 'utf8'), svg);
});

test('explains itself when there is nothing to film', async () => {
  const [missing, empty, binary, flag] = await Promise.all([
    cli(join(dir, 'nope')),
    makeRepo(dir, 'empty', []).then((r) => cli(r)),
    makeRepo(dir, 'binary', [{ 'logo.png': 'x' }]).then((r) => cli(r)),
    cli(dir, '--frames', 'lots'),
  ]);
  for (const r of [missing, empty, binary, flag]) {
    assert.equal(r.code, 1);
    assert.match(r.err, /^repo-life: /);
    assert.doesNotMatch(r.err, /\n\s+at /);
  }
  assert.match(binary.err, /no source files/);
  assert.match(flag.err, /--frames must be between/);
});
