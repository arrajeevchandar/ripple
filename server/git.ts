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
      (err, out, stderr) => {
        if (!err) return ok(out);
        // Never expose raw Git stderr, which can contain private paths and credentials.
        let message = 'Git could not read this revision. Check the branch, commit or PR number.';
        if (err.killed) message = 'Git timed out after 60 seconds. Try a local checkout.';
        else if (err.code === 'ENOENT')
          message = 'Check that Git is installed and the repository folder still exists.';
        else if (args.includes('clone') || args.includes('fetch')) {
          const details = stderr.toString();
          if (
            /could not resolve host|failed to connect|couldn't connect|SSL certificate/i.test(
              details,
            )
          )
            message = 'Cannot connect to GitHub. Check your network or add a local checkout.';
          else if (/couldn't find remote ref/i.test(details))
            message = 'GitHub could not find that branch or pull request.';
          else if (/username|authentication|not found|denied|403|401|credential/i.test(details))
            message = args.includes(githubHelper)
              ? 'GitHub denied access. Check the URL and run gh auth status to verify that your account has read access.'
              : 'GitHub could not open this repository anonymously. Check the URL or enable “Use GitHub CLI” for a private repository.';
          else
            message = 'GitHub could not transfer this repository. Retry or add a local checkout.';
        }
        fail(new InputError(message));
      },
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
  useGitHubCLI?: boolean;
};
// Reset inherited helpers for anonymous reads. Opt in only for this command on github.com.
const githubHelper = 'credential.https://github.com.helper=!gh auth git-credential';
export function githubOptions(useGitHubCLI = false) {
  return ['-c', 'credential.helper=', ...(useGitHubCLI ? ['-c', githubHelper] : [])];
}
export async function connect(
  location: string,
  id: string,
  useGitHubCLI = false,
): Promise<Repository> {
  const remote = /^https:\/\/github\.com\/([a-z0-9_-]+)\/([\w.-]+)\/?$/i.exec(location);
  if (remote && !['.', '..'].includes(remote[2])) {
    await mkdir(dataPath, { recursive: true });
    const dir = await mkdtemp(resolve(dataPath, 'repo-'));
    try {
      await git(dataPath, [
        ...githubOptions(useGitHubCLI),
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
    return {
      dir,
      name: remote[2].replace(/\.git$/, ''),
      location,
      sample: false,
      id,
      useGitHubCLI,
    };
  }
  if (
    !isAbsolute(location) ||
    /^(\\\\|\/\/)/.test(location) ||
    !(await stat(resolve(location, '.git')).catch(() => null))
  )
    throw new InputError('Use an absolute local Git root or a https://github.com/owner/repo URL.');
  return { dir: resolve(location), name: basename(location), location, sample: false, id };
}
export async function project(repo: Repository, refresh = false): Promise<Project> {
  const { dir, id, name, location, sample } = repo;
  if (refresh && repo.location.startsWith('https://'))
    await git(dir, [
      ...githubOptions(repo.useGitHubCLI),
      'fetch',
      '--atomic',
      '--depth=40',
      'origin',
      '+refs/heads/*:refs/heads/*',
    ]);
  const [history, branches, parents] = await Promise.all([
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
    // A documentation-only HEAD often hides the most recent meaningful change.
    gitText(
      dir,
      'log',
      '-1',
      '--first-parent',
      '--format=%P',
      'HEAD',
      '--',
      ...['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'mts', 'cts', 'html', 'htm', 'css'].map(
        (ext) => '*.' + ext,
      ),
      ...['node_modules', 'dist', 'build', 'coverage', 'vendor', '.next'].map(
        (d) => ':(exclude,glob)**/' + d + '/**',
      ),
      ':(exclude)*.min.js',
      ':(exclude)*.min.css',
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
    suggestedBase: parents.split(' ')[0] || 'HEAD',
    commits,
    refs: [...new Set(['HEAD', ...branches.split('\n').filter(Boolean)])],
  };
}
export async function revision(repo: Repository, ref: string) {
  if (!/^[\w][\w./~-]{0,180}$/.test(ref) || ref.includes('..'))
    throw new InputError('Invalid revision. Use a branch, HEAD, or a commit hash.');
  return gitText(repo.dir, 'rev-parse', '--verify', '--end-of-options', ref + '^{commit}');
}
// Apply a predictable budget in Git tree order. Keep scanning after a large file
// so one generated bundle cannot prevent the rest of a project from opening.
export function selectSources<T extends { path: string; size: number }>(entries: T[]) {
  const included: T[] = [];
  const omitted: string[] = [];
  let remaining = 6 * 1024 * 1024;
  for (const entry of entries) {
    if (included.length >= 600 || entry.size > 512 * 1024 || entry.size > remaining) {
      omitted.push(entry.path);
      continue;
    }
    remaining -= entry.size;
    included.push(entry);
  }
  return { included, omitted };
}
export async function snapshot(repo: Repository, sha: string): Promise<Snapshot> {
  const raw = (await git(repo.dir, ['ls-tree', '-rlz', sha])).toString();
  const entries = raw.split('\0').flatMap((row) => {
    const match = /^100\d+ blob ([a-f\d]+) +(\d+)\t(.+)$/i.exec(row);
    if (!match) return [];
    const [, hash, size, path] = match;
    if (
      !/\.(?:[cm]?[jt]sx?|html?|css)$/i.test(path) ||
      /(\.min\.(js|css)$|(^|\/)(node_modules|dist|build|coverage|vendor|\.next)\/)/.test(path)
    )
      return [];
    return [{ hash, path, size: Number(size) }];
  });
  if (!entries.length)
    throw new InputError(
      'No JavaScript or TypeScript, HTML or CSS sources found at this revision.',
    );
  const { included, omitted } = selectSources(entries);
  if (!included.length)
    throw new InputError(
      'All supported files exceed 512 KiB. Try a revision with smaller sources.',
    );
  const data = await git(
    repo.dir,
    ['cat-file', '--batch'],
    included.map((e) => e.hash + '\n').join(''),
  );
  let offset = 0;
  const files = included.map(({ path, size, hash }) => {
    const boundary = data.indexOf(10, offset);
    if (data.toString('utf8', offset, boundary) !== hash + ' blob ' + size)
      throw new InputError('Git returned an incomplete object.');
    const text = data.toString('utf8', boundary + 1, boundary + 1 + size);
    offset = boundary + size + 2;
    return { path, text };
  });
  return { files, sha, omitted };
}
