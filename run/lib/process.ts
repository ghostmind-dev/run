/**
 * @fileoverview `run process`: a project's processes, run by the runner
 *
 * `run process start <project>` starts the processes of a project in its runner
 * (see runner.ts): no pane, no tab, no terminal. `run process status`, `logs`,
 * `restart` and `stop` report, read and stop them; every reading command has
 * `--json`, which is how an agent works with them.
 *
 * Which processes: the `processes` blocks of the project's meta.json files
 * (see `processesOf` in projects.tsx). A routine named by a pane is not one:
 * it starts in its pane.
 *
 * @module
 */

import chalk from 'npm:chalk@5.3.0';
import { getSrc } from '../utils/divers.ts';
import { discoverProjects, type Project } from './projects.tsx';
import {
  readRunner,
  startProcesses,
  stopProcesses,
  supervise,
  allLogOf,
  tailLog,
  whatRuns,
  type ProcessDef,
  type ProcessStatus,
} from './runner.ts';

////////////////////////////////////////////////////////////////////////////////
// SELECTION
////////////////////////////////////////////////////////////////////////////////

/** What the end of a watcher's output looks like when it is in trouble */
const TROUBLE = /\b(error|failed|fatal|exited with|panic|crashloopbackoff)\b/i;

/** A probe that fails while a pod starts is the start, not trouble */
const STARTING = /\b(readiness|liveness|startup) probe failed\b/i;

/** The word in a line that says there is none: `"error": null`, `0 error(s)` */
const NO_ERROR = /\b(0|no) errors?\b|\berrors?["']?\s*[:=]\s*(null|false|none|0|undefined)\b/i;

/** What a watcher says once it works: trouble before it is over */
const SETTLED =
  /(deployments stabilized|watching for changes|\bis ready\b|compiled successfully|listening on|ready in \d)/i;

/**
 * Choose which processes of a project a command is about
 *
 * @param processes - The project's processes
 * @param options - `only`: these names; `profile`: the ones of that profile.
 *                  With neither, the ones that start by default (`auto`)
 * @returns The chosen processes, in their start order
 *
 * @example
 * ```typescript
 * selectProcesses(project.processes, { profile: 'web' }).map((entry) => entry.name);
 * // ['db', 'api', 'ui']
 * ```
 */
export function selectProcesses(
  processes: ProcessDef[],
  options: { profile?: string; only?: string[] } = {}
): ProcessDef[] {
  if (options.only?.length) {
    return processes.filter((entry) => options.only!.includes(entry.name));
  }
  return processes.filter(
    (entry) =>
      entry.isAuto && (!options.profile || entry.profiles.includes(options.profile))
  );
}

/**
 * Whether the end of a watcher's output shows trouble
 *
 * @param lines - The last lines of its output
 * @returns The last line that looks like an error among the last 30, when
 * nothing after it says the process works; null when none
 */
export function troubleIn(lines: string[]): string | null {
  const recent = lines
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('── run ·'))
    .slice(-30);
  for (let at = recent.length - 1; at >= 0; at--) {
    if (SETTLED.test(recent[at])) return null;
    if (
      TROUBLE.test(recent[at].replace(NO_ERROR, '')) &&
      !STARTING.test(recent[at])
    ) {
      return recent[at];
    }
  }
  return null;
}

////////////////////////////////////////////////////////////////////////////////
// HELPERS
////////////////////////////////////////////////////////////////////////////////

const rootOf = (options: { root?: string }) =>
  options.root ?? Deno.env.get('RUN_PROJECT') ?? Deno.cwd();

/**
 * Find a project by its name or its folder's; with no name, the project the
 * current folder belongs to
 */
export async function findProject(root: string, name?: string): Promise<Project> {
  const projects = await discoverProjects(root);
  if (name) {
    const project = projects.find(
      (entry) => entry.name === name || entry.path.split('/').pop() === name
    );
    if (!project) throw new Error(`no project named '${name}' under ${root}`);
    return project;
  }
  const here = await getSrc();
  const project =
    projects.find((entry) => entry.path === here) ??
    (await discoverProjects(here)).find((entry) => entry.path === here);
  if (!project) {
    throw new Error(`no project here: name one, or run this inside a project's folder`);
  }
  return project;
}

const list = (value?: string) =>
  (value ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);

////////////////////////////////////////////////////////////////////////////////
// STATUS
////////////////////////////////////////////////////////////////////////////////

/**
 * A process as `run process status` reports it
 */
export interface ProcessReport extends ProcessStatus {
  /**
   * A recent line of its output that looks like an error; null when none. It
   * says what the process wrote, not that it is down: `state` says that. An
   * error the process has been silent about for ten minutes is no longer one.
   */
  trouble: string | null;
  /** When it last wrote anything; null when it has no log */
  lastOutput: string | null;
}

/** After this long without a new line, an error at the end of a log is old news */
const TROUBLE_LIFE_MS = 10 * 60 * 1000;

/**
 * Read what each process of a project is doing
 *
 * @param project - The project
 * @returns One entry per process, with the trouble its output shows
 */
export async function readProcesses(project: Project): Promise<ProcessReport[]> {
  const processes = await readRunner(project.name, project.processes);
  return await Promise.all(
    processes.map(async (entry) => {
      let written: Date | null = null;
      try {
        written = (await Deno.stat(entry.log)).mtime;
      } catch {
        // No log yet
      }
      // What a process that exited last said stays; a running one's error
      // fades once it has gone quiet. One asked to stop has nothing to say.
      const isFresh =
        entry.state === 'exited' ||
        (entry.state === 'running' &&
          written !== null &&
          Date.now() - written.getTime() < TROUBLE_LIFE_MS);
      return {
        ...entry,
        trouble: isFresh ? troubleIn(await tailLog(entry.log, 40)) : null,
        lastOutput: written?.toISOString() ?? null,
      };
    })
  );
}

/** `3m`, `2h 05m`, `4d 3h`: how long ago an ISO date was */
export function ago(since: string | null): string {
  if (!since) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - Date.parse(since)) / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

////////////////////////////////////////////////////////////////////////////////
// COMMANDS
////////////////////////////////////////////////////////////////////////////////

async function upOne(
  project: Project,
  options: { profile?: string; only?: string; dryRun?: boolean }
): Promise<void> {
  const only = list(options.only);
  const unknown = only.filter(
    (name) => !project.processes.some((entry) => entry.name === name)
  );
  if (unknown.length > 0) {
    throw new Error(
      `${project.name}: no process named ${unknown.join(', ')} (it has: ${project.processes.map((entry) => entry.name).join(', ') || 'none'})`
    );
  }
  const wanted = selectProcesses(project.processes, { profile: options.profile, only });
  if (wanted.length === 0) {
    throw new Error(
      `${project.name}: no process` +
        (options.profile ? ` in profile ${options.profile}` : '') +
        ' (a `processes` block in a meta.json)'
    );
  }

  const before = await readRunner(project.name, project.processes);
  console.log(
    chalk.green(`${options.dryRun ? 'dry run: ' : ''}${project.name}, processes`)
  );

  const toStart: ProcessDef[] = [];
  for (const entry of wanted) {
    if (before.find((known) => known.name === entry.name)?.state === 'running') {
      console.log(chalk.gray(`  = ${entry.name}: already running`));
    } else {
      toStart.push(entry);
      console.log(`  ${chalk.green('▶')} ${entry.name}: ${whatRuns(entry)}`);
    }
  }
  if (!options.dryRun && toStart.length > 0) {
    await startProcesses(project.name, toStart);
  }
}

async function startCommand(
  name: string | undefined,
  options: {
    root?: string;
    profile?: string;
    only?: string;
    dryRun?: boolean;
    all?: boolean;
    everyProject?: boolean;
  }
): Promise<void> {
  // `--all` reads as "all of this project", and started every project on the
  // machine once: it is refused, and the long name says what it does
  if (options.all) {
    throw new Error(
      '--all is no longer taken here: without it, every automatic process of the project starts; ' +
        'for every project on the machine, say --every-project'
    );
  }
  if (!options.everyProject) {
    return await upOne(await findProject(rootOf(options), name), options);
  }
  const projects = (await discoverProjects(rootOf(options))).filter(
    (project) => selectProcesses(project.processes, { profile: options.profile }).length > 0
  );
  for (const project of projects) await upOne(project, options);
}

async function stopCommand(
  name: string | undefined,
  options: { root?: string; only?: string; dryRun?: boolean }
): Promise<void> {
  const project = await findProject(rootOf(options), name);
  const only = list(options.only);
  const held = (await readRunner(project.name, project.processes)).filter(
    (entry) => entry.state === 'running'
  );
  const wanted = held.filter((entry) => only.length === 0 || only.includes(entry.name));

  if (only.length > 0 && wanted.length === 0) {
    throw new Error(
      `${project.name}: nothing running named ${only.join(', ')} (running: ${held.map((entry) => entry.name).join(', ') || 'none'})`
    );
  }
  for (const entry of wanted) console.log(`  ${chalk.yellow('■')} ${entry.name}`);
  if (options.dryRun) return;

  // With no name the runner itself ends, running processes or not
  const wasThere = await stopProcesses(project.name, only.length > 0 ? only : []);
  console.log(
    chalk.gray(
      !wasThere
        ? `${project.name}: no runner was running`
        : wanted.length === 0
          ? `${project.name}: nothing was running; its runner is stopped`
          : 'stopped; a watcher started with --cleanup=false leaves its pods in the cluster'
    )
  );
}

async function restart(
  name: string,
  processes: string[],
  options: { root?: string }
): Promise<void> {
  const project = await findProject(rootOf(options), name);
  const wanted = selectProcesses(project.processes, { only: processes });
  const unknown = processes.filter((entry) => !wanted.some((def) => def.name === entry));
  if (unknown.length > 0 || wanted.length === 0) {
    throw new Error(
      `${project.name}: no process named ${unknown.join(', ') || '(none given)'} (it has: ${project.processes.map((entry) => entry.name).join(', ')})`
    );
  }
  // Stopped, then started from meta.json as it is now: a changed routine is
  // picked up
  await stopProcesses(project.name, wanted.map((entry) => entry.name));
  await startProcesses(project.name, wanted);
  for (const entry of wanted) console.log(`  ${chalk.green('↻')} ${entry.name}: ${whatRuns(entry)}`);
}

/** A process's state as one coloured word, as wide as the widest */
function mark(entry: ProcessReport): string {
  return markOf(entry) + ' '.repeat(Math.max(11 - plainLength(markOf(entry)), 0));
}

/** The length of a text without its colour codes */
function plainLength(text: string): number {
  // deno-lint-ignore no-control-regex
  return text.replace(/\x1b\[[0-9;]*m/g, '').length;
}

function markOf(entry: ProcessReport): string {
  if (entry.state === 'running') {
    // Running, whatever it wrote: an error in its output is shown beside it
    if (entry.healthState === 'unhealthy') return chalk.red('▲ unhealthy');
    if (entry.healthState === 'starting') return chalk.yellow('◐ starting');
    if (entry.healthState === 'healthy') return chalk.green('● healthy');
    return entry.trouble ? chalk.yellow('● running') : chalk.green('● running');
  }
  if (entry.state === 'waiting') return chalk.yellow('◌ waiting');
  if (entry.state === 'exited') return chalk.red(`✗ exit ${entry.exitCode ?? '?'}`);
  if (entry.state === 'stopped') return chalk.yellow('○ stopped');
  return chalk.gray('– down');
}

async function status(
  name: string | undefined,
  options: { root?: string; json?: boolean; all?: boolean }
): Promise<void> {
  const root = rootOf(options);
  // One project when it is named, or when the command runs inside one
  let single: Project | null = null;
  if (!options.all) {
    try {
      single = await findProject(root, name);
    } catch (error) {
      if (name) throw error;
    }
  }
  const projects = single
    ? [single]
    : (await discoverProjects(root)).filter((project) => project.processes.length > 0);
  const results = await Promise.all(
    projects.map(async (project) => ({
      project: project.name,
      path: project.path,
      processes: await readProcesses(project),
    }))
  );

  if (options.json) {
    console.log(JSON.stringify({ root, projects: results }, null, 2));
    return;
  }

  if (single) {
    const { processes } = results[0];
    if (processes.length === 0) {
      console.log(chalk.yellow(`${single.name}: no process`));
      return;
    }
    const width = Math.max(...processes.map((entry) => entry.name.length));
    const routineWidth = Math.min(Math.max(...processes.map((entry) => whatRuns(entry).length)), 40);
    for (const entry of processes) {
      console.log(
        `  ${mark(entry)}  ${entry.name.padEnd(width)}  ${whatRuns(entry).slice(0, routineWidth).padEnd(routineWidth)}  ` +
          chalk.gray(ago(entry.since).padEnd(8)) +
          (entry.restarts ? chalk.yellow(`restarted ${entry.restarts}x  `) : '') +
          (entry.healthNote && entry.healthState !== 'healthy'
            ? chalk.yellow(`${entry.healthNote.slice(0, 80)}  `)
            : '') +
          (entry.trouble
            ? (entry.state === 'exited' ? chalk.red : chalk.yellow)(
                `${entry.state === 'exited' ? 'last said' : 'wrote'}: ${entry.trouble.slice(0, 80)}`
              )
            : '')
      );
    }
    return;
  }

  const width = Math.max(...results.map((entry) => entry.project.length), 0);
  for (const { project, processes } of results) {
    const running = processes.filter((entry) => entry.state === 'running').length;
    const exited = processes
      .filter((entry) => entry.state === 'exited')
      .map((entry) => entry.name);
    const troubled = processes
      .filter((entry) => entry.trouble && entry.state === 'running')
      .map((entry) => entry.name);
    const count = `${running}/${processes.length}`;
    console.log(
      `${project.padEnd(width)}  ` +
        (running === 0
          ? chalk.gray(count)
          : running === processes.length
            ? chalk.green(count)
            : chalk.yellow(count)) +
        (exited.length > 0 ? chalk.red(`  exited: ${exited.join(', ')}`) : '') +
        (troubled.length > 0 ? chalk.yellow(`  errors in the output of: ${troubled.join(', ')}`) : '')
    );
  }
}

async function logs(
  name: string,
  process: string | undefined,
  options: { root?: string; follow?: boolean; lines?: string; json?: boolean }
): Promise<void> {
  const project = await findProject(rootOf(options), name);
  const entry = process
    ? (await readRunner(project.name, project.processes)).find(
        (known) => known.name === process
      )
    // No process named: the log they all write to, each line after its name
    : { name: null, state: null, log: allLogOf(project.name) };
  if (!entry) {
    throw new Error(
      `${project.name}: no process named '${process}' (it has: ${project.processes.map((def) => def.name).join(', ')})`
    );
  }

  const count = Number(options.lines ?? 80);
  // In the shared log a line is the process's name, a tab, then the line
  const width = Math.max(...project.processes.map((def) => def.name.length), 0);
  const read = async (lines: number) =>
    (await tailLog(entry.log, lines)).map((line) => {
      if (process) return line;
      const at = line.indexOf('\t');
      return at === -1 ? line : `${line.slice(0, at).padEnd(width)} │ ${line.slice(at + 1)}`;
    });
  let shown = await read(count);
  if (options.json) {
    console.log(
      JSON.stringify(
        { project: project.name, process: entry.name, state: entry.state, log: entry.log, lines: shown },
        null,
        2
      )
    );
    return;
  }
  if (shown.length > 0) console.log(shown.join('\n'));

  // Following reads the end of the file again and prints what was added
  while (options.follow) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const now = await read(2000);
    const last = shown[shown.length - 1];
    const from = last === undefined ? -1 : now.lastIndexOf(last);
    const added = from === -1 ? now.slice(shown.length === 0 ? 0 : -count) : now.slice(from + 1);
    if (added.length > 0) console.log(added.join('\n'));
    if (now.length > 0) shown = now;
  }
}

////////////////////////////////////////////////////////////////////////////////
// MAIN ENTRY POINT
////////////////////////////////////////////////////////////////////////////////

export default function commandProcess(program: any): void {
  const dev = program
    .command('process')
    .alias('ps')
    .description("a project's long-running processes, kept alive by the runner with no pane");

  const guarded =
    <T extends unknown[]>(action: (...args: T) => Promise<void>) =>
    async (...args: T) => {
      try {
        await action(...args);
      } catch (error: any) {
        console.error(chalk.red(`❌ ${error?.message ?? error}`));
        Deno.exit(1);
      }
    };
  const root = [
    '--root <path>',
    'folder holding the projects (default: $RUN_PROJECT, else the current folder)',
  ] as const;

  dev
    .command('start')
    .description(
      'start the processes of a project in its runner; what already runs is left as it is'
    )
    .argument('[project]', "the project (default: the current folder's)")
    .option('--every-project', 'every project that has processes, not only this one')
    .option('--all', 'refused: it reads as all of this project; see --every-project')
    .option('--profile <name>', 'only the processes of this profile')
    .option('--only <processes>', 'only these processes, separated by commas')
    .option('--dry-run', 'show what would start without starting it')
    .option(...root)
    .action(guarded(startCommand));

  dev
    .command('stop')
    .description("stop a project's processes; with no --only, its runner too")
    .argument('[project]', "the project (default: the current folder's)")
    .option('--only <processes>', 'only these processes, separated by commas')
    .option('--dry-run', 'show what would stop without stopping it')
    .option(...root)
    .action(guarded(stopCommand));

  dev
    .command('restart')
    .description('stop then start processes of a project again, from meta.json as it is now')
    .argument('<project>', 'the project')
    .argument('<process...>', 'the processes, as `run process status` names them')
    .option(...root)
    .action(guarded(restart));

  dev
    .command('status')
    .description('what the processes are doing: of one project, or of all')
    .argument('[project]', "the project (default: the current folder's, else every project)")
    .option('--all', 'every project, one line each')
    .option('--json', 'print it as JSON: state, pid, since, exit code, log file, last output, trouble')
    .option(...root)
    .action(guarded(status));

  dev
    .command('logs')
    .description("print the end of one process's output, or of all of them together")
    .argument('<project>', 'the project')
    .argument('[process]', 'the process, as `run process status` names it; none: all of them, in the order the lines came')
    .option('--lines <n>', 'how many lines from the end (default: 80)')
    .option('--follow', 'keep printing what is added')
    .option('--json', 'print the lines as JSON, with the state and the log file')
    .option(...root)
    .action(guarded(logs));

  // What `run process start` starts in the background: not for a person to type
  dev
    .command('supervise', { hidden: true })
    .argument('<project>')
    .action(async (project: string) => {
      await supervise(project);
    });
}
