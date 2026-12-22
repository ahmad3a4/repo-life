// Entry point of the GitHub Action. GitHub's Node 24 runs this file as it is; there is no build step.
import { appendFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildFilm, parseOptions } from './film.ts';
import { cloneHistory } from './git.ts';
import { publish } from './publish.ts';
import { render } from './render.ts';

const env = process.env;
const input = (name: string): string => (env[`INPUT_${name.toUpperCase()}`] ?? '').trim();

async function main(): Promise<void> {
  const server = env.GITHUB_SERVER_URL ?? 'https://github.com';
  const repository = env.GITHUB_REPOSITORY;
  if (!repository) throw new Error('GITHUB_REPOSITORY is not set. This runs inside GitHub Actions; use the CLI elsewhere');
  const branch = input('branch') || 'repo-life';
  const file = input('file') || 'repo-life.svg';
  if (!/^[\w-][\w.-]*\.svg$/.test(file)) throw new Error(`file must be a plain name ending in .svg, not "${file}"`);
  const options = parseOptions(
    { name: input('name') || repository, frames: input('frames'), cells: input('cells'), seconds: input('seconds') },
    (key) => key,
  );
  authenticate(server, input('token'));

  const work = await mkdtemp(join(env.RUNNER_TEMP ?? tmpdir(), 'repo-life-'));
  const clone = join(work, 'clone');
  try {
    // Our own clone: it always has full history, and never touches the job's checkout.
    const warning = await cloneHistory(`${server}/${repository}`, clone);
    if (warning) command('warning', warning);
    const film = await buildFilm(clone, options);
    const svg = render(film);
    const path = join(work, file);
    await writeFile(path, svg);
    const changed = await publish(clone, branch, file, svg).catch(explainPush);

    const url = `${server}/${repository}/raw/${branch}/${file}`;
    const tool = `${server}/${env.GITHUB_ACTION_REPOSITORY || repository}`;
    const embed = `[![The life of ${repository}](${url})](${tool})`;
    console.log(`${changed ? 'Published' : 'Already up to date:'} ${url}`);
    await append(env.GITHUB_OUTPUT, `file=${path}\nurl=${url}\nchanged=${changed}\n`);
    await append(env.GITHUB_STEP_SUMMARY, `${embed}\n\nAdd it to your README:\n\n\`\`\`markdown\n${embed}\n\`\`\`\n`);
  } finally {
    await rm(clone, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

/** Hands git the token through its environment, so it never shows up in arguments, URLs or errors. */
function authenticate(server: string, token: string): void {
  env.GIT_TERMINAL_PROMPT = '0';
  if (!token) return;
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  command('add-mask', basic);
  env.GIT_CONFIG_COUNT = '1';
  env.GIT_CONFIG_KEY_0 = `http.${server}/.extraheader`;
  env.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${basic}`;
}

function explainPush(e: Error): never {
  if (/\b403\b|permission .*denied|write access/i.test(e.message)) {
    throw new Error('GitHub refused the push. Add this to the workflow:\n\npermissions:\n  contents: write');
  }
  throw e;
}

const append = async (path: string | undefined, text: string) => (path ? appendFile(path, text) : undefined);

function command(name: string, text: string): void {
  console.log(`::${name}::${text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')}`);
}

main().catch((e: Error) => {
  command('error', `repo-life: ${e.message}`);
  process.exitCode = 1;
});
