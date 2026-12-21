import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, stat, rm } from 'node:fs/promises';
import { resolve, isAbsolute, basename } from 'node:path';
import type { Snapshot, Project } from '../shared/model';
import { InputError } from './analysis';

export function git(cwd: string, args: string[], input = ''): Promise<Buffer> {
  return new Promise((ok, fail) => {
    const child = execFile(
      'git',
      ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args],
      {
        cwd,
        windowsHide: true,
        timeout: 60000,
        encoding: 'buffer',
        maxBuffer: 12 * 1024 * 1024,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: '0',
          GCM_INTERACTIVE: 'never',
          GIT_NO_LAZY_FETCH: '1',
        },
      },
      (err, out) =>
        err
          ? fail(
              new InputError(
                'Git could not read the repository or revision. Check the address, access and commit history.',
              ),
            )
          : ok(out),
    );
    child.stdin?.on('error', () => {}).end(input);
  });
}
export const gitText = async (dir: string, ...args: string[]) =>
  (await git(dir, args)).toString().trim();
export const dataPath = resolve('.ripple');
export type Repository = {
  dir: string;
  name: string;
  location: string;
  sample: boolean;
  id: string;
};
export async function connect(location: string, id: string): Promise<Repository> {
  const remote = /^https:\/\/github\.com\/([a-z0-9_-]+)\/([\w.-]+)\/?$/i.exec(location);
  if (remote && !['.', '..'].includes(remote[2])) {
    await mkdir(dataPath, { recursive: true });
    const dir = await mkdtemp(resolve(dataPath, 'repo-'));
    try {
      await git(dataPath, [
        '-c',
        'credential.helper=',
        'clone',
        '--bare',
        '--depth=40',
        '--no-single-branch',
        '--no-tags',
        '--',
        location,
        dir,
      ]);
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      throw error;
    }
    return { dir, name: remote[2].replace(/\.git$/, ''), location, sample: false, id };
  }
  if (
    !isAbsolute(location) ||
    /^(\\\\|\/\/)/.test(location) ||
    !(await stat(resolve(location, '.git')).catch(() => null))
  )
    throw new InputError(
      'Use an absolute local Git root or a public https://github.com/owner/repo URL.',
    );
  return { dir: resolve(location), name: basename(location), location, sample: false, id };
}
export async function project(repo: Repository, refresh = false): Promise<Project> {
  const { dir, id, name, location, sample } = repo;
  if (refresh && repo.location.startsWith('https://'))
    await git(dir, [
      '-c',
      'credential.helper=',
      'fetch',
      '--atomic',
      '--depth=40',
      'origin',
      '+refs/heads/*:refs/heads/*',
    ]);
  const [history, branches] = await Promise.all([
    gitText(dir, 'log', '-80', '--all', '--date-order', '--format=%H%x09%aI%x09%s'),
    gitText(
      dir,
      'for-each-ref',
      '--count=150',
      '--sort=-committerdate',
      '--format=%(refname:short)',
      'refs/heads',
      'refs/remotes',
    ),
  ]);
  if (!history) throw new InputError('The repository needs a commit first.');
  const commits = history.split('\n').map((row) => {
    const [sha, date, ...subject] = row.split('\t');
    return { sha, date, message: subject.join(' ') };
  });
  return {
    id,
    name,
    location,
    sample,
    commits,
    refs: [...new Set(['HEAD', ...branches.split('\n').filter(Boolean)])],
  };
}
export async function revision(repo: Repository, ref: string) {
  if (!/^[\w][\w./~-]{0,180}$/.test(ref) || ref.includes('..'))
    throw new InputError('Invalid revision. Use a branch, HEAD, or a commit hash.');
  return gitText(repo.dir, 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}');
}
export async function snapshot(repo: Repository, sha: string): Promise<Snapshot> {
  const raw = (await git(repo.dir, ['ls-tree', '-rlz', sha])).toString();
  const entries = raw.split('\0').flatMap((row) => {
    const match = /^100\d+ blob ([a-f\d]+) +(\d+)\t(.+)$/i.exec(row);
    if (!match) return [];
    const [, hash, size, path] = match;
    if (
      !/\.[cm]?[jt]sx?$/i.test(path) ||
      /(\.min\.js$|(^|\/)(node_modules|dist|build|coverage|vendor|\.next)\/)/.test(path)
    )
      return [];
    return [{ hash, path, size: Number(size) }];
  });
  if (!entries.length)
    throw new InputError('No JavaScript or TypeScript sources found at this revision.');
  if (
    entries.length > 600 ||
    entries.some((f) => f.size > 512 * 1024) ||
    entries.reduce((n, f) => n + f.size, 0) > 6 * 1024 * 1024
  )
    throw new InputError('Choose a smaller project (600 sources, 512 KiB per file, 6 MiB total).');
  const data = await git(
    repo.dir,
    ['cat-file', '--batch'],
    entries.map((e) => e.hash + '\n').join(''),
  );
  let offset = 0;
  const files = entries.map(({ path, size, hash }) => {
    const boundary = data.indexOf(10, offset);
    if (data.toString('utf8', offset, boundary) !== hash + ' blob ' + size)
      throw new InputError('Git returned an incomplete object.');
    const text = data.toString('utf8', boundary + 1, boundary + 1 + size);
    offset = boundary + size + 2;
    return { path, text };
  });
  return { files, sha };
}
