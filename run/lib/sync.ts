/**
 * @fileoverview Bring every project up to date with its remote, and say what
 * is not there yet
 *
 * `run sync` is the start of work: it fetches every project and fast-forwards
 * the ones that are only behind. `run sync --done` is the end of work: it
 * changes nothing and lists what is not on the remote yet. Neither knows
 * which machine it runs on: each compares a folder with its remote.
 *
 * @module
 */

import chalk from 'npm:chalk@5.3.0';
import { discoverProjects } from './projects.tsx';
import { readMuxState } from './mux.ts';

////////////////////////////////////////////////////////////////////////////////
// GIT STATE
////////////////////////////////////////////////////////////////////////////////

/**
 * What `git status --porcelain=v2 --branch` says about a folder
 */
export interface GitState {
  /** The checked-out branch; `(detached)` when on no branch */
  branch: string;
  /** Whether the branch follows a branch of a remote */
  hasUpstream: boolean;
  /** Commits not pushed */
  ahead: number;
  /** Commits not pulled, as of the last fetch */
  behind: number;
  /** Uncommitted files, untracked ones included */
  files: number;
}

/**
 * Parse the output of `git status --porcelain=v2 --branch`
 *
 * @param output - What git printed
 * @returns The branch, its distance from its upstream and the uncommitted files
 *
 * @example
 * ```typescript
 * parseStatus('# branch.head dev\n# branch.upstream origin/dev\n# branch.ab +1 -2');
 * // { branch: 'dev', hasUpstream: true, ahead: 1, behind: 2, files: 0 }
 * ```
 */
export function parseStatus(output: string): GitState {
  const lines = output.split('\n').filter(Boolean);
  const [, ahead, behind] =
    output.match(/^# branch\.ab \+(\d+) -(\d+)$/m) ?? [];

  return {
    branch: output.match(/^# branch\.head (.+)$/m)?.[1] ?? '(detached)',
    hasUpstream: /^# branch\.upstream /m.test(output),
    ahead: Number(ahead ?? 0),
    behind: Number(behind ?? 0),
    files: lines.filter((line) => !line.startsWith('#')).length,
  };
}

/**
 * What `run sync` does with a project
 *
 * - `pull`: fast-forward it
 * - `ok`: nothing to pull
 * - `open`, `dirty`, `diverged`, `no-upstream`: left as it is, for a person
 */
export type SyncPlan =
  | 'pull'
  | 'ok'
  | 'open'
  | 'dirty'
  | 'diverged'
  | 'no-upstream';

/**
 * Decide what `run sync` does with a project, after its fetch
 *
 * @param state - Its git state
 * @param isOpen - Whether its workspace is open (a watcher may be running)
 * @returns The plan; only `pull` changes the folder
 */
export function planSync(state: GitState, isOpen: boolean): SyncPlan {
  if (!state.hasUpstream) return 'no-upstream';
  if (state.behind === 0) return 'ok';
  if (state.ahead > 0) return 'diverged';
  if (state.files > 0) return 'dirty';
  if (isOpen) return 'open';
  return 'pull';
}

/**
 * What keeps a project from being fully on its remote
 *
 * @param state - Its git state
 * @returns One phrase per reason; empty when everything is pushed
 */
export function pendingOf(state: GitState): string[] {
  return [
    state.files > 0
      ? `${state.files} uncommitted file${state.files > 1 ? 's' : ''}`
      : '',
    state.ahead > 0
      ? `${state.ahead} commit${state.ahead > 1 ? 's' : ''} not pushed`
      : '',
    !state.hasUpstream
      ? state.branch === '(detached)'
        ? 'on no branch'
        : `branch ${state.branch} has no upstream`
      : '',
  ].filter(Boolean);
}

////////////////////////////////////////////////////////////////////////////////
// RUNNING GIT
////////////////////////////////////////////////////////////////////////////////

async function git(
  path: string,
  args: string[]
): Promise<{ isOk: boolean; output: string }> {
  try {
    const { success, stdout, stderr } = await new Deno.Command('git', {
      args: ['-C', path, ...args],
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
      // Never stop on a question nobody is there to answer
      env: { GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1' },
    }).output();
    const decoder = new TextDecoder();
    return {
      isOk: success,
      output: (decoder.decode(stdout) + decoder.decode(stderr)).trim(),
    };
  } catch (error) {
    return { isOk: false, output: String(error) };
  }
}

/**
 * Run a task on every item, a few at a time
 */
async function pooled<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await task(items[index]);
      }
    })
  );
  return results;
}

////////////////////////////////////////////////////////////////////////////////
// SYNC
////////////////////////////////////////////////////////////////////////////////

/**
 * What happened to one project
 */
export interface SyncResult {
  name: string;
  path: string;
  branch: string | null;
  /**
   * `updated`, `ok`, `skipped` (left for a person), `failed` (git refused),
   * `pending` (with --done: not fully on the remote) or `no git`
   */
  result: 'updated' | 'ok' | 'skipped' | 'failed' | 'pending' | 'no git';
  /** Why, in a few words; empty for `ok` */
  detail: string;
}

async function syncOne(
  project: { name: string; path: string },
  isOpen: boolean,
  isDone: boolean,
  isDryRun = false
): Promise<SyncResult> {
  const base = { name: project.name, path: project.path };
  const status = () => git(project.path, ['status', '--porcelain=v2', '--branch']);

  const before = await status();
  if (!before.isOk) {
    return { ...base, branch: null, result: 'no git', detail: 'not a repository' };
  }
  let state = parseStatus(before.output);

  if (isDone) {
    const pending = pendingOf(state);
    return {
      ...base,
      branch: state.branch,
      result: pending.length > 0 ? 'pending' : 'ok',
      detail: pending.join(', '),
    };
  }

  const { output: remotes } = await git(project.path, ['remote']);
  if (!remotes) {
    return { ...base, branch: state.branch, result: 'skipped', detail: 'no remote' };
  }

  const fetched = await git(project.path, ['fetch', '--quiet', '--prune']);
  if (!fetched.isOk) {
    return {
      ...base,
      branch: state.branch,
      result: 'failed',
      detail: `fetch failed: ${fetched.output.split('\n').pop()}`,
    };
  }

  state = parseStatus((await status()).output);
  const behind = `${state.behind} commit${state.behind > 1 ? 's' : ''} behind`;
  const skipped = (detail: string): SyncResult => ({
    ...base,
    branch: state.branch,
    result: 'skipped',
    detail,
  });

  switch (planSync(state, isOpen)) {
    case 'ok':
      return { ...base, branch: state.branch, result: 'ok', detail: '' };
    case 'no-upstream':
      return skipped(
        state.branch === '(detached)'
          ? 'on no branch'
          : `branch ${state.branch} has no upstream`
      );
    case 'diverged':
      return skipped(`diverged: ${behind}, ${state.ahead} ahead`);
    case 'dirty':
      return skipped(`${behind}, but ${state.files} uncommitted file${state.files > 1 ? 's' : ''}`);
    case 'open':
      return skipped(`${behind}, but its workspace is open (a watcher may be running)`);
    case 'pull': {
      if (isDryRun) {
        return { ...base, branch: state.branch, result: 'updated', detail: `would pull ${state.behind} commit${state.behind > 1 ? 's' : ''}` };
      }
      const merged = await git(project.path, ['merge', '--ff-only', '--quiet', '@{u}']);
      return merged.isOk
        ? { ...base, branch: state.branch, result: 'updated', detail: `pulled ${state.behind} commit${state.behind > 1 ? 's' : ''}` }
        : {
            ...base,
            branch: state.branch,
            result: 'failed',
            detail: `pull failed: ${merged.output.split('\n').pop()}`,
          };
    }
  }
}

/**
 * Sync every project under a root, or the one named
 *
 * @param root - The folder holding the projects
 * @param options - `only`: one project's name; `isDone`: list what is not on
 *                  the remote instead of pulling; `isDryRun`: fetch, but
 *                  only say what would be pulled
 * @returns One result per repository, in the order of `run projects`
 */
export async function syncProjects(
  root: string,
  options: { only?: string; isDone?: boolean; isDryRun?: boolean } = {}
): Promise<SyncResult[]> {
  const [found, mux] = await Promise.all([
    discoverProjects(root),
    options.isDone
      ? Promise.resolve({ workspaces: [] as { label: string }[] })
      : readMuxState(),
  ]);

  const wanted = found.filter(
    (project) =>
      !options.only ||
      project.name === options.only ||
      project.path.split('/').pop() === options.only
  );
  const open = new Set(mux.workspaces.map((workspace) => workspace.label));

  // Two projects can live in one repository: sync it once
  const seen = new Set<string>();
  const unique: typeof wanted = [];
  for (const project of wanted) {
    const { isOk, output } = await git(project.path, ['rev-parse', '--show-toplevel']);
    const key = isOk ? output : project.path;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(project);
  }

  return pooled(unique, 8, (project) =>
    syncOne(project, project.label !== null && open.has(project.label), !!options.isDone, !!options.isDryRun)
  );
}

////////////////////////////////////////////////////////////////////////////////
// MAIN ENTRY POINT
////////////////////////////////////////////////////////////////////////////////

export default function sync(program: any): void {
  program
    .command('sync')
    .description(
      'bring every project up to date with its remote (--done: list what is not pushed)'
    )
    .argument('[project]', 'only this project')
    .option(
      '--root <path>',
      'folder holding the projects (default: $RUN_PROJECT, else the current folder)'
    )
    .option(
      '--done',
      'change nothing: list uncommitted files, unpushed commits and branches with no upstream; exit 1 when there are any'
    )
    .option('--dry-run', 'fetch, then say what would be pulled without pulling')
    .option('--json', 'print the result of every project as JSON')
    .action(
      async (
        only: string | undefined,
        options: { root?: string; done?: boolean; dryRun?: boolean; json?: boolean }
      ) => {
        const root = options.root ?? Deno.env.get('RUN_PROJECT') ?? Deno.cwd();
        const results = await syncProjects(root, { only, isDone: options.done, isDryRun: options.dryRun });

        if (only && results.length === 0) {
          console.error(`no project named '${only}' under ${root}`);
          Deno.exit(1);
        }

        const count = (result: SyncResult['result']) =>
          results.filter((entry) => entry.result === result).length;
        const isFailing = options.done
          ? count('pending') > 0
          : count('failed') > 0;

        if (options.json) {
          console.log(JSON.stringify({ root, done: !!options.done, projects: results }, null, 2));
          Deno.exit(isFailing ? 1 : 0);
        }

        const width = Math.max(...results.map((entry) => entry.name.length), 0);
        const mark: Record<string, string> = {
          updated: chalk.green('↓'),
          skipped: chalk.yellow('!'),
          failed: chalk.red('✗'),
          pending: chalk.yellow('!'),
        };
        for (const entry of results) {
          if (!mark[entry.result]) continue;
          console.log(`${mark[entry.result]} ${entry.name.padEnd(width)}  ${entry.detail}`);
        }

        const summary = options.done
          ? [
              `${count('ok')} on their remote`,
              count('pending') ? `${count('pending')} not` : '',
            ]
          : [
              `${count('ok')} up to date`,
              count('updated') ? `${count('updated')} updated` : '',
              count('skipped') ? `${count('skipped')} left for you` : '',
              count('failed') ? `${count('failed')} failed` : '',
            ];
        console.log(chalk.dim(summary.filter(Boolean).join(', ')));
        Deno.exit(isFailing ? 1 : 0);
      }
    );
}
