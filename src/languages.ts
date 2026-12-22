/** Extension -> [language, colour]. Colours follow GitHub's, lifted where too dark for a dark card. */
const TABLE: Record<string, [string, string]> = {
  ts: ['TypeScript', '#4a9bf0'], tsx: ['TypeScript', '#4a9bf0'], mts: ['TypeScript', '#4a9bf0'], cts: ['TypeScript', '#4a9bf0'],
  js: ['JavaScript', '#f1e05a'], jsx: ['JavaScript', '#f1e05a'], mjs: ['JavaScript', '#f1e05a'], cjs: ['JavaScript', '#f1e05a'],
  go: ['Go', '#22c3ee'], rs: ['Rust', '#f0a27a'], py: ['Python', '#5b9fe0'], rb: ['Ruby', '#e5484d'],
  java: ['Java', '#d9903a'], kt: ['Kotlin', '#b18cff'], swift: ['Swift', '#ff6a4d'], scala: ['Scala', '#e8505b'],
  c: ['C', '#a9b4c2'], h: ['C', '#a9b4c2'], cc: ['C++', '#ff6f9f'], cpp: ['C++', '#ff6f9f'], hpp: ['C++', '#ff6f9f'],
  cs: ['C#', '#43c04a'], php: ['PHP', '#8f9be0'], dart: ['Dart', '#19c9b8'], zig: ['Zig', '#f0a63c'],
  ex: ['Elixir', '#b48ad0'], exs: ['Elixir', '#b48ad0'], erl: ['Erlang', '#e0559a'], hs: ['Haskell', '#9a8ad0'],
  lua: ['Lua', '#6d7cff'], pl: ['Perl', '#4fb8d6'], r: ['R', '#4f9cf0'], jl: ['Julia', '#c07ae0'],
  sh: ['Shell', '#8ce04f'], bash: ['Shell', '#8ce04f'], ps1: ['PowerShell', '#5c8fd6'],
  html: ['HTML', '#f0643c'], css: ['CSS', '#a070d8'], scss: ['CSS', '#a070d8'], less: ['CSS', '#a070d8'],
  vue: ['Vue', '#4fc78e'], svelte: ['Svelte', '#ff5a30'], sql: ['SQL', '#e39a2d'], proto: ['Protobuf', '#7fd0c0'],
  po: ['Translations', '#5fa899'], pot: ['Translations', '#5fa899'], arb: ['Translations', '#5fa899'], xlf: ['Translations', '#5fa899'],
  md: ['Docs', '#8b98a9'], mdx: ['Docs', '#8b98a9'], rst: ['Docs', '#8b98a9'], txt: ['Docs', '#8b98a9'],
  json: ['Data', '#9a8f7a'], yaml: ['Data', '#9a8f7a'], yml: ['Data', '#9a8f7a'], toml: ['Data', '#9a8f7a'], xml: ['Data', '#9a8f7a'],
};

const COLORS = new Map(Object.values(TABLE));

export function languageOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return (dot > 0 && TABLE[name.slice(dot + 1).toLowerCase()]?.[0]) || 'Other';
}

export const colorOf = (language: string): string => COLORS.get(language) ?? '#76818f';

const SKIP_DIR = /^deps\/|(^|\/)(node_modules|vendor|third_party|bower_components|dist|_workspace|\.yarn)\//;
const SKIP_FILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|composer\.lock|Gemfile\.lock|poetry\.lock|uv\.lock|go\.sum)$/;
const SKIP_EXT = /\.(png|jpe?g|gif|svg|ico|webp|avif|bmp|psd|ai|eps|sketch|fig|pdf|mp[34]|mov|webm|wav|ogg|woff2?|ttf|otf|eot|zip|gz|tgz|bz2|xz|jar|wasm|exe|dll|so|dylib|bin|dat|map|snap|min\.js|min\.css)$/i;

/** Written by people, not vendored, generated or binary. */
export const isSource = (path: string): boolean => !SKIP_DIR.test(path) && !SKIP_FILE.test(path) && !SKIP_EXT.test(path);
