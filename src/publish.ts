import { git } from './git.ts';

/** Proof that a branch is ours to overwrite. Changing it orphans every branch already published. */
const MARK = 'Generated-by: repo-life';
const PREVIOUS = 'refs/repo-life/previous';
const BOT = ['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com'];

/**
 * Puts one file on its own branch of `origin` as a single commit without a parent, so years of
 * updates never add up. That takes a force-push, so any branch we didn't create is refused.
 * Returns false when the branch already holds exactly this file.
 */
export async function publish(repo: string, branch: string, file: string, content: string): Promise<boolean> {
  const ref = `refs/heads/${branch}`;
  await git(repo, ['check-ref-format', ref]).catch(() => {
    throw new Error(`"${branch}" is not a valid branch name`);
  });
  const blob = (await git(repo, ['hash-object', '-w', '--stdin'], content)).trim();
  const tree = (await git(repo, ['mktree'], `100644 blob ${blob}\t${file}\n`)).trim();

  const tip = await remoteTip(repo, ref);
  if (tip) {
    await git(repo, ['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', `+${ref}:${PREVIOUS}`]);
    const raw = await git(repo, ['cat-file', 'commit', PREVIOUS]);
    const split = raw.indexOf('\n\n');
    const isRoot = !/^parent /m.test(raw.slice(0, split));
    if (!isRoot || !raw.slice(split).split('\n').includes(MARK)) {
      throw new Error(`the branch "${branch}" already exists and has other work on it, so it was left alone. Choose another name with the "branch" input`);
    }
    if ((await git(repo, ['rev-parse', `${PREVIOUS}^{tree}`])).trim() === tree) return false;
  }

  const commit = (await git(repo, [...BOT, 'commit-tree', tree, '-m', `Update ${file}`, '-m', MARK])).trim();
  // The lease makes the push fail if anyone touched the branch since we looked at it.
  await git(repo, ['push', '--quiet', `--force-with-lease=${ref}:${tip}`, 'origin', `${commit}:${ref}`]);
  return true;
}

async function remoteTip(repo: string, ref: string): Promise<string> {
  const lines = (await git(repo, ['ls-remote', 'origin', ref])).split('\n').map((l) => l.split('\t'));
  return lines.find(([, name]) => name === ref)?.[0] ?? '';
}
