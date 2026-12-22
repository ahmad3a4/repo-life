import type { Cell, Group } from './cells.ts';
import { colorOf } from './languages.ts';
import { layoutFilm, pickLandmarks, pickRegions, type Rect } from './layout.ts';
import type { Release, Timeline } from './timeline.ts';

export interface Film {
  name: string;
  root: Group;
  cells: Cell[];
  timeline: Timeline;
  fileCounts: number[];
  releases: Release[];
  seconds: number;
}

const W = 1200;
const H = 640;
const MAP: Rect = { x: 32, y: 92, w: W - 64, h: 440 };
const BAR = { x: 32, w: W - 64, top: 548, base: 580 };
/** Share of the loop spent resting on the last frame. */
const HOLD = 0.14;
const COOLING = 0.74;
const DIM = 0.2;

export function render(film: Film): string {
  const { root, cells, timeline, seconds } = film;
  const frames = timeline.frames;
  const F = frames.length;
  const last = F - 1;
  const hold = Math.max(1, Math.round((last * HOLD) / (1 - HOLD)));
  const moving = last / (last + hold);
  const film_ = (values: string[]) => values.concat(Array(hold).fill(values[last])).join(';');
  const time = `dur="${seconds}s" repeatCount="indefinite"`;

  const regions = pickRegions(root, 10);
  const layout = layoutFilm(root, MAP, new Set(regions), 2);

  // Tiles
  const moved: string[] = [];
  const still: string[] = [];
  for (const cell of cells) {
    const shapes = layout.cells.get(cell)!.map(tile);
    const heat = heatOf(cell);
    const fill = colorOf(cell.language);
    moved.push(`<path fill="${fill}"><animate attributeName="d" ${time} values="${film_(shapes)}"/>` +
      `<animate attributeName="fill-opacity" ${time} values="${film_(heat)}"/></path>`);
    if (cell.sizes[last] > 0) still.push(`<path fill="${fill}" fill-opacity="${heat[last]}" d="${shapes[last]}"/>`);
  }

  // Names, riding along with the directory or large file they belong to
  const named = [
    ...regions.map((r) => ({ label: shorten(r.path, 30), rects: layout.groups.get(r)! })),
    ...pickLandmarks(root, regions, 4).map((c) => ({ label: c.path.slice(c.path.lastIndexOf('/') + 1), rects: layout.cells.get(c)! })),
  ];
  for (const { label, rects } of named) {
    const fits = rects.map((r) => r.w > label.length * 9.4 + 18 && r.h > 34);
    if (!fits.some(Boolean)) continue;
    const spots = rects.map((r) => `${Math.round(r.x) + 10} ${Math.round(r.y) + 24}`);
    moved.push(`<text class="d" opacity="0">${esc(label)}` +
      `<animateTransform attributeName="transform" type="translate" ${time} values="${film_(spots)}"/>` +
      `<animate attributeName="opacity" ${time} values="${film_(fits.map((ok) => (ok ? '1' : '0')))}"/></text>`);
    if (fits[last]) still.push(`<text class="d" transform="translate(${spots[last]})">${esc(label)}</text>`);
  }

  // Date and counters: one tall strip of lines, stepped behind a one-line window
  const step = 50;
  const dates = frames.map((f) => new Date(f.time * 1000).toLocaleString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }));
  const stats = frames.map((f, i) => {
    const release = film.releases.filter((r) => r.time <= f.time).pop();
    return `${plural(film.fileCounts[i], 'file')} · ${bytes(root.sizes[i])} · ${plural(f.commits, 'commit')}${release ? ` · ${release.label}` : ''}`;
  });
  const line = (i: number, y: number) =>
    `<text class="t" x="${W - 32}" y="${y}">${dates[i]}</text><text class="s" x="${W - 32}" y="${y + 25}">${esc(stats[i])}</text>`;
  const stripSteps = film_(frames.map((_, i) => `0 ${-i * step * 2}`));
  const strip = `<g clip-path="url(#w)"><g>${frames.map((_, i) => line(i, 44 + i * step * 2)).join('')}` +
    `<animateTransform attributeName="transform" type="translate" calcMode="discrete" ${time} values="${stripSteps}"/></g></g>`;

  // Timeline
  const days = frames.map((f, i) => (i ? Math.max(1, (f.time - frames[i - 1].time) / 86400) : 1));
  const pace = frames.map((f, i) => (i ? (f.commits - frames[i - 1].commits) / days[i] : 0));
  const top = [...pace].sort((a, b) => a - b)[Math.floor(last * 0.97)] || 1;
  const slot = BAR.w / last;
  const bars = pace.slice(1).map((p, i) => {
    const h = Math.max(1, Math.round(Math.sqrt(Math.min(1, p / top)) * (BAR.base - BAR.top)));
    return `M${(BAR.x + i * slot).toFixed(1)} ${BAR.base}v${-h}h${Math.max(1, slot - 2).toFixed(1)}v${h}z`;
  }).join('');
  const sweep = `${time} keyTimes="0;${moving.toFixed(4)};1"`;
  const x = (t: number) => BAR.x + timeline.position(t) * BAR.w;

  // One line of flowing text, so spacing is right whatever font the viewer has
  const legend = `<text class="s l" x="32" y="70">${topLanguages(cells, last)
    .map((lang, i) => `<tspan${i ? ' dx="16"' : ''} fill="${colorOf(lang)}">■</tspan><tspan dx="6">${esc(lang)}</tspan>`)
    .join('')}<tspan dx="22" fill="#6b7886">brighter = just changed</tspan></text>`;

  const summary = `${film.name}: ${dates[0]} to ${dates[last]}. ${stats[last]}.`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="ti">
<title id="ti">${esc(summary)}</title>
<style>
text{font-family:ui-sans-serif,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;fill:#e6edf3}
.n{font-size:28px;font-weight:650}.t{font-size:28px;font-weight:650;text-anchor:end;font-variant-numeric:tabular-nums}
.s{font-size:17px;fill:#9aa7b4;text-anchor:end;font-variant-numeric:tabular-nums}.l{text-anchor:start}
.d{font-size:17px;font-weight:600;paint-order:stroke;stroke:#0d1117;stroke-width:5px;stroke-linejoin:round}
.y{font-size:15px;fill:#8492a0;text-anchor:middle;font-variant-numeric:tabular-nums}.v{fill:#ffb35c}
@media (prefers-reduced-motion:reduce){.m{display:none!important}.f{display:inline!important}.b{clip-path:none!important}}
</style>
<clipPath id="w"><rect x="400" y="8" width="${W - 400}" height="72"/></clipPath>
<clipPath id="p"><rect x="${BAR.x}" y="${BAR.top - 8}" width="${BAR.w}" height="60"><animate attributeName="width" ${sweep} values="0;${BAR.w};${BAR.w}"/></rect></clipPath>
<rect width="${W}" height="${H}" rx="14" fill="#0d1117"/>
<text class="n" x="32" y="44">${esc(shorten(film.name, 36))}</text>
${legend}
<g class="m" display="none"><set attributeName="display" to="inline"/>
${strip}
${moved.join('\n')}
</g>
<g class="f"><set attributeName="display" to="none"/>
${line(last, 44)}
${still.join('\n')}
</g>
<path fill="#2b3440" d="${bars}"/>
<path class="b" fill="#7d8b99" clip-path="url(#p)" d="${bars}"/>
<g class="m" display="none"><set attributeName="display" to="inline"/><rect y="${BAR.top - 6}" width="2" height="${BAR.base - BAR.top + 8}" fill="#fff"><animate attributeName="x" ${sweep} values="${BAR.x};${BAR.x + BAR.w};${BAR.x + BAR.w}"/></rect></g>
${axis(film, x)}
</svg>
`;
}

/**
 * Integer pixels, with a one-pixel gutter. Every frame shares one command shape so it can tween.
 * An absent tile keeps its long side, so it opens like a door instead of leaving a hole.
 */
export function tile(r: Rect): string {
  const x0 = Math.round(r.x);
  const y0 = Math.round(r.y);
  const w = Math.max(0, Math.round(r.x + r.w) - x0 - 1);
  const h = Math.max(0, Math.round(r.y + r.h) - y0 - 1);
  return `M${x0} ${y0}h${w}v${h}h-${w}z`;
}

/** Tiles light up when their contents change, then cool. */
export function heatOf(cell: Pick<Cell, 'changed' | 'sizes'>): string[] {
  let heat = 0;
  return Array.from(cell.changed, (c, f) => {
    heat = Math.max(Math.pow(c, 0.7), heat * COOLING);
    if (cell.sizes[f] === 0) heat = 0;
    return (DIM + (1 - DIM) * heat).toFixed(2).replace(/^0/, '').replace(/0+$/, '').replace(/\.$/, '');
  });
}

function axis(film: Film, x: (t: number) => number): string {
  const { frames } = film.timeline;
  const out: string[] = [];
  // Earlier items win when labels compete for space
  const row = (items: { at: number; label: string; gap: number }[], y: number, cls: string, tick: boolean) => {
    const taken: [number, number][] = [];
    for (const { at, label, gap } of items) {
      const half = label.length * 4.6;
      const cx = Math.min(W - 32 - half, Math.max(32 + half, at));
      if (taken.some(([a, b]) => cx - half < b + gap && cx + half > a - gap)) continue;
      taken.push([cx - half, cx + half]);
      if (tick) out.push(`<path fill="#ffb35c" d="M${at.toFixed(1)} ${BAR.base + 3}l4 5l-4 5l-4 -5z"/>`);
      out.push(`<text class="y ${cls}" x="${cx.toFixed(1)}" y="${y}">${esc(label)}</text>`);
    }
  };
  const y0 = new Date(frames[0].time * 1000).getUTCFullYear();
  const y1 = new Date(frames[frames.length - 1].time * 1000).getUTCFullYear();
  const years = [];
  for (let y = y0 + 1; y <= y1; y++) years.push({ at: x(Date.UTC(y, 0, 1) / 1000), label: String(y), gap: 14 });
  const majors = film.releases.filter((r) => r.major);
  const minors = majors.length >= 3 ? [] : film.releases.filter((r) => !r.major);
  const releases = [...majors.map((r) => ({ at: x(r.time), label: r.label, gap: 14 })),
    ...minors.map((r) => ({ at: x(r.time), label: r.label, gap: 70 }))];
  row(releases, BAR.base + 28, 'v', true);
  row(years, releases.length ? BAR.base + 48 : BAR.base + 28, '', false);
  return out.join('\n');
}

function topLanguages(cells: Cell[], frame: number): string[] {
  const totals = new Map<string, number>();
  for (const c of cells) totals.set(c.language, (totals.get(c.language) ?? 0) + c.sizes[frame]);
  const all = [...totals.values()].reduce((a, b) => a + b, 0) || 1;
  return [...totals].filter(([, n]) => n / all > 0.01).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([l]) => l);
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const shorten = (s: string, max: number) => (s.length <= max ? s : `…${s.slice(1 - max)}`);
const plural = (n: number, word: string) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;
const bytes = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : n >= 1e3 ? `${Math.round(n / 1e3)} KB` : `${n} B`);
