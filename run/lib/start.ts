/**
 * @fileoverview Start and status for the project of the current folder
 *
 * `run project start [profile]` brings the project's workspace up to what its
 * meta.json files describe and starts the routines of one profile (all of
 * them without one). It never restarts anything: a pane already running
 * something is left as it is, so starting a second profile that shares a pane
 * with the first (the database, say) only starts what is missing. A workspace
 * opened earlier without starting anything can be started later the same way.
 *
 * `run project status` shows each pane that names a routine and what it runs now.
 *
 * @module
 */

import process from 'node:process';
import chalk from 'npm:chalk@5.3.0';
import { getSrc } from '../utils/divers.ts';
import { backend } from './mux.ts';
import { readRunner, startProcesses, whatRuns } from './runner.ts';
import {
  discoverProjects,
  readServerState,
  readPanes,
  runSelf,
  type PaneRoutine,
  type PaneState,
  type Project,
} from './projects.tsx';

////////////////////////////////////////////////////////////////////////////////
// PLAN
////////////////////////////////////////////////////////////////////////////////

/**
 * What `run project start` does with each routine it was asked for
 */
export interface StartPlan {
  /** Idle panes: the routine is typed into them */
  start: { routine: PaneRoutine; pane: PaneState }[];
  /** Panes already running something: left as they are */
  busy: { routine: PaneRoutine; pane: PaneState }[];
  /** Routines whose pane is not open in the workspace */
  missing: PaneRoutine[];
}

/**
 * The profiles a project's panes name, in the order they first appear
 */
export function profilesOf(routines: PaneRoutine[]): string[] {
  return [...new Set(routines.flatMap(({ profiles }) => profiles))];
}

/**
 * Decide which panes to start for a profile, or for all routines when profile
 * is null
 *
 * @param routines - The routines the project's panes name
 * @param panes - The panes of its open workspace, as they are now
 * @param profile - The profile to start; null starts every routine
 */
export function planStart(
  routines: PaneRoutine[],
  panes: PaneState[],
  profile: string | null
): StartPlan {
  const plan: StartPlan = { start: [], busy: [], missing: [] };

  for (const routine of routines) {
    if (profile && !routine.profiles.includes(profile)) continue;
    const pane = panes.find(
      (entry) => entry.tab === routine.tab && entry.name === routine.pane
    );
    if (!pane) {
      plan.missing.push(routine);
    } else if (pane.isIdle) {
      plan.start.push({ routine, pane });
    } else {
      plan.busy.push({ routine, pane });
    }
  }

  return plan;
}

////////////////////////////////////////////////////////////////////////////////
// HELPERS
////////////////////////////////////////////////////////////////////////////////

/**
 * The project the current folder belongs to, with its routines
 */
async function currentProject(needsWorkspace = true): Promise<Project> {
  const root = await getSrc();
  const project = (await discoverProjects(root)).find(
    (entry) => entry.path === root
  );
  if (!project) {
    throw new Error(`no project here: no meta.json with "type": "project" above ${Deno.cwd()}`);
  }
  if (needsWorkspace && !project.label) {
    throw new Error(`${project.name} defines no workspace`);
  }
  return project;
}

/**
 * The panes of the project's open workspace; null when it is not open
 */
async function openPanes(project: Project): Promise<PaneState[] | null> {
  const server = await readServerState();
  const workspace = server.workspaces.find(
    (entry) => entry.label === project.label
  );
  if (!workspace) return null;
  return await readPanes(workspace.workspace_id, project.routines, project.tabs);
}

const where = (routine: PaneRoutine) => `${routine.tab}/${routine.pane}`;

/**
 * What a pane runs, as it was typed: the installed `run` is a Deno shim, so
 * `deno run … /bin/cmd.ts routine dev` reads back as `run routine dev`
 */
const shown = (running: string) =>
  running.replace(/^deno run .*?\/bin\/cmd\.ts(?=\s|$)/, 'run');

////////////////////////////////////////////////////////////////////////////////
// START
////////////////////////////////////////////////////////////////////////////////

async function start(profile: string | null, isDryRun: boolean): Promise<void> {
  const project = await currentProject();

  if (project.routines.length === 0 && project.processes.length === 0) {
    console.log(chalk.yellow(`${project.name}: no pane names a routine, and it has no process`));
    return;
  }

  // A routine that is a process starts in the runner, not in its pane
  const paneRoutines = project.routines.filter(
    (routine) =>
      !project.processes.some(
        (entry) => entry.path === routine.path && entry.routine === routine.routine
      )
  );
  const profiles = [
    ...new Set([
      ...profilesOf(project.routines),
      ...project.processes.flatMap((entry) => entry.profiles),
    ]),
  ];
  if (profile && !profiles.includes(profile)) {
    throw new Error(
      `${project.name} has no profile '${profile}'` +
        (profiles.length > 0 ? ` (profiles: ${profiles.join(', ')})` : ' (no profiles)')
    );
  }

  // Open the workspace, or add the tabs it lacks; existing tabs are untouched
  if (!isDryRun) {
    const init = await runSelf(
      ['workspace', 'init', project.label!, '--all', '--no-focus'],
      project.path
    );
    if (!init.isOk) {
      throw new Error(`could not open ${project.label}:\n${init.output}`);
    }
  }

  const panes = (await openPanes(project)) ?? [];
  const plan = planStart(paneRoutines, panes, profile);

  console.log(
    chalk.green(
      `${isDryRun ? 'dry run: ' : ''}${project.name}, ${profile ? `profile ${profile}` : 'all routines'}`
    )
  );

  const wanted = project.processes.filter(
    (entry) => entry.isAuto && (!profile || entry.profiles.includes(profile))
  );
  const known = await readRunner(project.name, project.processes);
  const toStart = wanted.filter(
    (entry) => known.find((other) => other.name === entry.name)?.state !== 'running'
  );
  for (const entry of wanted) {
    console.log(
      toStart.includes(entry)
        ? `  ${chalk.green('▶')} ${entry.name}: ${whatRuns(entry)} ${chalk.gray('(runner)')}`
        : chalk.gray(`  = ${entry.name}: already running (runner)`)
    );
  }
  if (!isDryRun && toStart.length > 0) await startProcesses(project.name, toStart);

  for (const { routine, pane } of plan.start) {
    // A pane that has wandered to another folder still runs its own routine
    const command =
      pane.cwd === routine.path
        ? `run routine ${routine.routine}`
        : `run -p ${routine.path} routine ${routine.routine}`;
    if (!isDryRun) {
      try {
        await backend().type(pane.paneId, command);
      } catch (error: any) {
        console.log(chalk.red(`  ✗ ${where(routine)}: ${error?.message ?? error}`));
        continue;
      }
    }
    console.log(`  ${chalk.green('▶')} ${where(routine)}: ${routine.routine}`);
  }
  for (const { routine, pane } of plan.busy) {
    console.log(
      chalk.gray(`  = ${where(routine)}: already running ${shown(pane.running)}`)
    );
  }
  for (const routine of plan.missing) {
    console.log(
      chalk.yellow(
        `  ? ${where(routine)}: no pane '${routine.pane}' in tab ${routine.tab} (renamed or closed)`
      )
    );
  }

  if (plan.start.length === 0 && plan.missing.length === 0 && toStart.length === 0) {
    console.log(chalk.gray('  nothing to start'));
  }
}

////////////////////////////////////////////////////////////////////////////////
// STATUS
////////////////////////////////////////////////////////////////////////////////

async function status(): Promise<void> {
  const project = await currentProject();
  const panes = await openPanes(project);
  const profiles = profilesOf(project.routines);

  console.log(
    chalk.green(`${project.name}`) +
      chalk.gray(` · workspace ${project.label} ${panes ? 'open' : 'not open'}`)
  );
  if (profiles.length > 0) {
    console.log(chalk.gray(`profiles: ${profiles.join(', ')}`));
  }
  if (project.routines.length === 0) {
    console.log(chalk.yellow('no pane names a routine'));
    return;
  }

  const width = Math.max(...project.routines.map((routine) => where(routine).length));
  const routineWidth = Math.max(
    ...project.routines.map((routine) => routine.routine.length)
  );

  for (const routine of project.routines) {
    const pane = panes?.find(
      (entry) => entry.tab === routine.tab && entry.name === routine.pane
    );
    const state = !pane
      ? chalk.gray('– not open')
      : pane.isIdle
        ? chalk.yellow('○ idle    ')
        : chalk.green('● running ');
    console.log(
      `  ${state}  ${where(routine).padEnd(width)}  ${routine.routine.padEnd(routineWidth)}  ` +
        chalk.cyan((routine.profiles.join(',') || '-').padEnd(12)) +
        (pane && !pane.isIdle ? chalk.gray(`  ${shown(pane.running)}`) : '')
    );
  }
}

////////////////////////////////////////////////////////////////////////////////
// MAIN ENTRY POINT
////////////////////////////////////////////////////////////////////////////////

export default async function commandStart(program: any) {
  // `run project …` acts on the project of the current folder;
  // `run projects` is every project at once
  const project = program
    .command('project')
    .description(
      "the project of the current folder: its processes panel; start its routines, see what runs"
    )
    .action(async () => {
      // Alone, `run project` opens the processes panel of this folder's project
      try {
        const found = await currentProject(false);
        const { openPanel } = await import('./panel.tsx');
        if (await openPanel(found)) {
          // R in the panel: the command runs again in a child, so that code
          // changed since this process started is the one that runs
          const entry = new URL('../bin/cmd.ts', import.meta.url).href;
          const child = new Deno.Command(Deno.execPath(), {
            args: ['run', '-A', entry, ...Deno.args],
            stdin: 'inherit',
            stdout: 'inherit',
            stderr: 'inherit',
          }).spawn();
          // This process only waits: it must not go on reading the keyboard,
          // or it takes the first key meant for the new panel
          try {
            process.stdin.pause();
            process.stdin.unref();
          } catch {
            // Nothing was reading
          }
          Deno.exit((await child.status).code);
        }
        Deno.exit(0);
      } catch (error: any) {
        console.error(chalk.red(`❌ ${error?.message ?? error}`));
        Deno.exit(1);
      }
    });

  project
    .command('start')
    .description(
      "start the routines of this folder's project: one profile, or all; what already runs is left as it is"
    )
    .argument('[profile]', 'the profile to start (default: every routine)')
    .option('--dry-run', 'show what would start without typing anything')
    .action(async (profile: string | undefined, options: { dryRun?: boolean }) => {
      try {
        await start(profile ?? null, options.dryRun ?? false);
      } catch (error: any) {
        console.error(chalk.red(`❌ ${error?.message ?? error}`));
        Deno.exit(1);
      }
    });

  project
    .command('status')
    .description("show what each routine pane of this folder's project is running")
    .action(async () => {
      try {
        await status();
      } catch (error: any) {
        console.error(chalk.red(`❌ ${error?.message ?? error}`));
        Deno.exit(1);
      }
    });
}
