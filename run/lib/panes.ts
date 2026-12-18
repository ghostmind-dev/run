/**
 * @fileoverview `run session start` and `status`: the routines a session's panes name
 *
 * `run session start [session] [profile]` brings a project's session up
 * to what its meta.json describes and types the routines of one profile (all
 * of them without one) into their panes. It never restarts anything: a pane
 * already running something is left as it is. `run session status` shows
 * each pane that names a routine and what it runs now.
 *
 * @module
 */

import { dirname } from 'node:path';
import chalk from 'npm:chalk@5.3.0';
import { getSrc } from '../utils/divers.ts';
import { backend } from './mux.ts';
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
 * What `run workspace start` does with each routine it was asked for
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
 * The project a workspace belongs to; without a name, the current folder's
 */
async function projectOf(label?: string): Promise<Project> {
  const here = await getSrc();
  const project = label
    ? (await discoverProjects(Deno.env.get('RUN_PROJECT') ?? dirname(here))).find(
        (entry) => entry.label === label || entry.name === label
      )
    : (await discoverProjects(here)).find((entry) => entry.path === here);
  if (!project) {
    throw new Error(
      label
        ? `no project has a session named '${label}'`
        : `no project here: no meta.json with "type": "project" above ${Deno.cwd()}`
    );
  }
  if (!project.label) {
    throw new Error(`${project.name} defines no session`);
  }
  return project;
}

/**
 * Whether a project has a workspace of that name
 */
async function isWorkspace(label: string): Promise<boolean> {
  try {
    await projectOf(label);
    return true;
  } catch {
    return false;
  }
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

async function start(
  label: string | undefined,
  profile: string | null,
  isDryRun: boolean
): Promise<void> {
  const project = await projectOf(label);

  if (project.routines.length === 0) {
    console.log(chalk.yellow(`${project.name}: no pane names a routine`));
    return;
  }

  const paneRoutines = project.routines;
  const profiles = profilesOf(project.routines);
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

  if (plan.start.length === 0 && plan.missing.length === 0) {
    console.log(chalk.gray('  nothing to start'));
  }
}

////////////////////////////////////////////////////////////////////////////////
// STATUS
////////////////////////////////////////////////////////////////////////////////

async function status(label: string | undefined, isJson = false): Promise<void> {
  const project = await projectOf(label);
  const panes = await openPanes(project);
  const profiles = profilesOf(project.routines);

  if (isJson) {
    // What an agent needs: each pane that names a routine, and what it runs now
    console.log(
      JSON.stringify(
        {
          project: project.name,
          session: project.label,
          isOpen: panes !== null,
          profiles,
          panes: project.routines.map((routine) => {
            const pane = panes?.find(
              (entry) => entry.tab === routine.tab && entry.name === routine.pane
            );
            return {
              tab: routine.tab,
              pane: routine.pane,
              routine: routine.routine,
              profiles: routine.profiles,
              state: !pane ? 'not open' : pane.isIdle ? 'idle' : 'running',
              running: pane && !pane.isIdle ? pane.running : null,
            };
          }),
        },
        null,
        2
      )
    );
    return;
  }

  console.log(
    chalk.green(`${project.name}`) +
      chalk.gray(` · session ${project.label} ${panes ? 'open' : 'not open'}`)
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

/**
 * Add `start` and `status` to a command group
 *
 * @param group - `run session` (or one of its other names), or `run project`
 * @param isHere - For `run project`: the current folder's project only, so no
 *                 session is named
 */
export function registerPaneCommands(group: any, isHere = false): void {
  const startCommand = group
    .command('start')
    .description(
      "type the routines the panes name into them: one profile, or all; what already runs is left as it is"
    );
  if (isHere) {
    startCommand
      .argument('[profile]', 'the profile to start (default: every routine)')
      .option('--dry-run', 'show what would start without typing anything')
      .action(async (profile: string | undefined, options: { dryRun?: boolean }) => {
        try {
          await start(undefined, profile ?? null, options.dryRun ?? false);
        } catch (error: any) {
          console.error(chalk.red(`❌ ${error?.message ?? error}`));
          Deno.exit(1);
        }
      });
  }
  if (!isHere) startCommand
    .argument('[session]', "the session (default: the current folder's project)")
    .argument('[profile]', 'the profile to start (default: every routine)')
    .option('--dry-run', 'show what would start without typing anything')
    .action(
      async (
        label: string | undefined,
        profile: string | undefined,
        options: { dryRun?: boolean }
      ) => {
        try {
          // One word alone is a workspace when one has that name, else a
          // profile of the current folder's project
          if (label && !profile && !(await isWorkspace(label))) {
            await start(undefined, label, options.dryRun ?? false);
            return;
          }
          await start(label, profile ?? null, options.dryRun ?? false);
        } catch (error: any) {
          console.error(chalk.red(`❌ ${error?.message ?? error}`));
          Deno.exit(1);
        }
      }
    );

  const statusCommand = group
    .command('status')
    .description('show what each pane that names a routine is running')
    .option('--json', 'as JSON');
  if (!isHere) {
    statusCommand.argument('[session]', "the session (default: the current folder's project)");
  }
  statusCommand
    .action(async (...args: any[]) => {
      const label: string | undefined = isHere ? undefined : args[0];
      const options: { json?: boolean } = isHere ? args[0] : args[1];
      try {
        await status(label, options?.json ?? false);
      } catch (error: any) {
        console.error(chalk.red(`❌ ${error?.message ?? error}`));
        Deno.exit(1);
      }
    });
}
