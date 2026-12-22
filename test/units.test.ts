import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCells } from '../src/cells.ts';
import { repairDates, type Snapshot } from '../src/git.ts';
import { isSource, languageOf } from '../src/languages.ts';
import { layoutFilm, type Rect } from '../src/layout.ts';
import { heatOf, tile } from '../src/render.ts';
import { buildTimeline, pickReleases } from '../src/timeline.ts';

const AREA: Rect = { x: 10, y: 20, w: 1000, h: 400 };

/** A made-up project: files come, grow and go. Deterministic. */
function project(files: number, frames: number) {
  const sizes = new Map<string, number>();
  const snapshots: Snapshot[] = [];
  for (let f = 0; f < frames; f++) {
    const snap: Snapshot = new Map();
    for (let i = 0; i < files; i++) {
      const born = i % frames;
      const dies = i % 7 === 0 ? born + 3 : Infinity;
      if (f < born || f >= dies) continue;
      const oid = `${i}-${Math.floor(f / (1 + (i % 4)))}`;
      sizes.set(oid, 50 + ((i * 7919) % 5000) + f * (i % 13) * 20);
      snap.set(`${['src', 'test', 'docs'][i % 3]}/${i % 5}/f${i}.ts`, oid);
    }
    snapshots.push(snap);
  }
  return { snapshots, sizes };
}

test('tiles stay within budget and account for every byte', () => {
  const { snapshots, sizes } = project(500, 12);
  for (const budget of [1, 7, 60, 200]) {
    const { cells } = buildCells(snapshots, sizes, budget);
    assert.ok(cells.length <= budget, `${cells.length} tiles for a budget of ${budget}`);
    snapshots.forEach((snap, f) => {
      const expected = [...snap.values()].reduce((n, oid) => n + sizes.get(oid)!, 0);
      const actual = cells.reduce((n, c) => n + c.sizes[f], 0);
      assert.ok(Math.abs(expected - actual) < 1e-6);
    });
  }
});

test('area is proportional to bytes and tiles never overlap', () => {
  const { snapshots, sizes } = project(300, 10);
  const { root, cells } = buildCells(snapshots, sizes, 80);
  const layout = layoutFilm(root, AREA, new Set(), 0);
  for (let f = 0; f < snapshots.length; f++) {
    const rects = cells.map((c) => layout.cells.get(c)![f]);
    const area = rects.reduce((n, r) => n + r.w * r.h, 0);
    rects.forEach((r, i) => assert.ok(Math.abs((r.w * r.h) / area - cells[i].sizes[f] / root.sizes[f]) < 1e-9));
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const [a, b] = [rects[i], rects[j]];
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        assert.ok(ox < 1e-6 || oy < 1e-6, `tiles ${i} and ${j} overlap in frame ${f}`);
      }
    }
  }
});

test('tiles never trade places', () => {
  const { snapshots, sizes } = project(200, 10);
  const { root, cells } = buildCells(snapshots, sizes, 50);
  const { cells: placed } = layoutFilm(root, AREA, new Set(), 0);
  const e = 1e-6;
  for (let i = 0; i < cells.length; i++) {
    for (let j = i + 1; j < cells.length; j++) {
      const a = placed.get(cells[i])!;
      const b = placed.get(cells[j])!;
      // One of the four relations must hold in every single frame.
      const holds = [
        a.every((r, f) => r.x + r.w <= b[f].x + e),
        a.every((r, f) => b[f].x + b[f].w <= r.x + e),
        a.every((r, f) => r.y + r.h <= b[f].y + e),
        a.every((r, f) => b[f].y + b[f].h <= r.y + e),
      ];
      assert.ok(holds.includes(true), `tiles ${i} and ${j} swapped sides`);
    }
  }
});

test('timeline covers the whole history and never runs backwards', () => {
  const day = 86400;
  const chain = Array.from({ length: 500 }, (_, i) => ({ oid: String(i), time: 1e9 + i * day + (i > 250 ? 900 * day : 0) }));
  const { frames, position } = buildTimeline({ chain, allTimes: Float64Array.from(chain, (c) => c.time) }, 40);
  assert.equal(frames.length, 40);
  assert.equal(frames[0].oid, '0');
  assert.equal(frames[39].oid, '499');
  assert.equal(frames[39].commits, 500);
  frames.forEach((f, i) => assert.ok(i === 0 || f.time >= frames[i - 1].time));
  assert.equal(position(chain[0].time), 0);
  assert.equal(position(chain[499].time), 1);
});

test('unbelievable commit dates are repaired', () => {
  const year = 365.25 * 86400;
  const dates = (...years: number[]) => {
    const chain = years.map((y, i) => ({ oid: String(i), time: (y - 1970) * year }));
    repairDates(chain);
    return chain.map((c) => Math.round(c.time / year + 1970));
  };
  assert.deepEqual(dates(1972, 1974, 1988, 2008, 2009, 2010), [2008, 2008, 2008, 2008, 2009, 2010]);
  assert.deepEqual(dates(2010, 2099, 2012, 2013), [2010, 2013, 2013, 2013]); // a clock set to the future
  assert.deepEqual(dates(2010, 2018, 2019), [2010, 2018, 2019]); // a long pause is still real
  assert.deepEqual(dates(2015), [2015]);
});

test('releases skip patches, pre-releases and backports', () => {
  const tags = ['v0.9.0', 'v1.0.0-rc.1', 'v1.0.0', 'v1.0.1', '2.0', 'v1.1.0', 'pkg@2.1.0', 'nightly'].map((name, i) => ({ name, time: i + 1 }));
  assert.deepEqual(pickReleases(tags, 0, 100).map((r) => r.label), ['v0.9', 'v1', 'v2']);
  assert.deepEqual(pickReleases(tags, 0, 100).map((r) => r.major), [false, true, true]);
  const renumbered = ['release.r59', 'release.r60.0', 'go1.1', 'go1.2', 'go1.21.0'].map((name, i) => ({ name, time: i + 1 }));
  assert.deepEqual(pickReleases(renumbered, 0, 100).map((r) => r.label), ['v1.1', 'v1.2', 'v1.21']);
  const dated = ['1.0.0', 'translation/20172701.01', '1.1.0', '2024.1.0'].map((name, i) => ({ name, time: i + 1 }));
  assert.deepEqual(pickReleases(dated, 0, 100).map((r) => r.label), ['v1', 'v1.1', 'v2024.1']);
});

test('source filter drops vendored, generated and binary files', () => {
  for (const p of ['src/a.ts', 'README.md', 'Makefile', 'vendored/a.go', 'lib/distance.js', 'src/deps/a.ts']) assert.ok(isSource(p), p);
  for (const p of ['vendor/a.go', 'deps/v8/a.cc', 'x/node_modules/a.js', 'package-lock.json', 'logo.PNG', 'a.min.js', 'media/logo.ai']) assert.ok(!isSource(p), p);
  assert.equal(languageOf('a/b.TS'), 'TypeScript');
  assert.equal(languageOf('.gitignore'), 'Other');
});

test('tiles heat up on change and then cool', () => {
  const heat = heatOf({ changed: Float64Array.of(1, 0, 0, 1), sizes: Float64Array.of(9, 9, 9, 9) }).map(Number);
  assert.equal(heat[0], 1);
  assert.ok(heat[1] < heat[0] && heat[2] < heat[1]);
  assert.equal(heat[3], 1);
});

test('absent tiles keep the same path commands', () => {
  const shape = (d: string) => d.replace(/-?\d+/g, '#');
  assert.equal(shape(tile({ x: 1, y: 2, w: 0, h: 30 })).replace('h-#', 'h#'), shape(tile({ x: 1, y: 2, w: 40, h: 30 })).replace('h-#', 'h#'));
});
