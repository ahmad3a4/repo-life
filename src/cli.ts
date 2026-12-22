#!/usr/bin/env node
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { gzipSync } from 'node:zlib';
import { buildFilm, DEFAULTS, parseOptions } from './film.ts';
import { render } from './render.ts';

const HELP = `repo-life [path] [options]

Turns a git repository's history into one animated SVG.

  -o, --out <file>      output file (default: repo-life.svg)
      --name <text>     title (default: owner/name from the origin remote)
      --seconds <n>     length of the loop (default: ${DEFAULTS.seconds})
      --frames <n>      history snapshots to read (default: ${DEFAULTS.frames})
      --cells <n>       most tiles to draw (default: ${DEFAULTS.cells})
  -h, --help            show this help
`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o', default: 'repo-life.svg' },
      name: { type: 'string' },
      seconds: { type: 'string' },
      frames: { type: 'string' },
      cells: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return void process.stdout.write(HELP);
  const started = performance.now();
  const film = await buildFilm(resolve(positionals[0] ?? '.'), parseOptions(values, (key) => `--${key}`));
  const svg = render(film);
  const out = resolve(values.out);
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, svg);
  const kb = (n: number) => `${Math.round(n / 1024)} KB`;
  console.log(`${out}\n${film.cells.length} tiles, ${film.timeline.frames.length} frames, ` +
    `${kb(Buffer.byteLength(svg))} (${kb(gzipSync(svg).length)} gzipped), ${((performance.now() - started) / 1000).toFixed(1)}s\n` +
    'Open it in a browser to watch it.');
}

main().catch((e: Error) => {
  console.error(`repo-life: ${e.message}`);
  process.exitCode = 1;
});
