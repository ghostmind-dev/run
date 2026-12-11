/**
 * @fileoverview A project's dev routines, running in the background
 *
 * `run dev up <project>` starts the dev routine of each app of a project in
 * the project's workspace, without showing it. A workspace that is not open
 * is created with one tab per app; one that is open gets the tabs it lacks,
 * and a pane it already has for a routine is the one used, so a watcher never
 * runs twice. `run dev status`, `run dev logs` and `run dev down` report, read
 * and stop them.
 *
 * Which routines: the panes of the project's meta.json files that name a
 * routine called `dev_keep` or `dev`. Nothing new is configured.
 *
 * @module
 */

import chalk from 'npm:chalk@5.3.0';
import { backend, readMuxPanes, readMuxState, type MuxPane } from './mux.ts';
import {
  DEV_ROUTINE,
  devPaneOf,
  discoverProjects,
  type PaneRoutine,
  type Project,
} from './projects.tsx';

////////////////////////////////////////////////////////////////////////////////
// PLAN
////////////////////////////////////////////////////////////////////////////////

/** What the end of a watcher's output looks like when it is in trouble */
const TROUBLE = /\b(error|failed|fatal|exited with|panic|crashloopbackoff)\b/i;

/**
 * One app of a project whose dev routine runs in the background
 */
export interface DevApp {
  /** Its name for `--only` and `logs`: its tab, or its pane when two share a tab */
  name: string;
  /** The tab and the pane its routine is defined for */
  tab: string;
  pane: string;
  /** Folder of the meta.json that defines the routine */
  path: string;
  routine: string;
  profiles: string[];
}

/**
 * The workspace `run dev` 0.21.0 used, before it used the project's own:
 * `run dev up` renames one that is still open
 */
export function legacyLabel(project: string): string {
  return `${project}-dev`;
}

/**
 * The apps of a project that have a background dev routine
 *
 * An app is a pane naming a routine called `dev_keep` or `dev`; it is named
 * after its tab (after its pane when two of them share a tab). Apps in a
 * folder called `db` come first, so a database starts before what reads it.
 *
 * @param routines - The routines the project's panes name
 * @param options - `profile`: only the panes of that profile; `only`: only
 *                  these apps, by tab or pane name
 * @returns The apps, in start order
 *
 * @example
 * ```typescript
 * const apps = devApps(project.routines, { profile: 'web' });
 * console.log(apps.map((app) => app.name)); // ['db', 'api', 'ui']
 * ```
 */
export function devApps(
  routines: PaneRoutine[],
  options: { profile?: string; only?: string[] } = {}
): DevApp[] {
  const dev = routines.filter((entry) => DEV_ROUTINE.test(entry.routine));
  const isShared = (tab: string) =>
    dev.filter((entry) => entry.tab === tab).length > 1;

  const apps = dev
    .filter((entry) => !options.profile || entry.profiles.includes(options.profile))
    .filter(
      (entry) =>
        !options.only?.length ||
        options.only.includes(entry.tab) ||
        options.only.includes(entry.pane)
    )
    .map((entry) => ({
      name: isShared(entry.tab) ? entry.pane : entry.tab,
      tab: entry.tab,
      pane: entry.pane,
      path: entry.path,
      routine: entry.routine,
      profiles: entry.profiles,
    }));

  const isDatabase = (app: DevApp) => app.path.split('/').pop() === 'db';
  return [...apps.filter(isDatabase), ...apps.filter((app) => !isDatabase(app))];
}

/**
 * Whether the end of a watcher's output shows trouble
 *
 * @param output - The text of its pane
 * @returns The last line that looks like an error among the last 30; null when none
 */
export function troubleIn(output: string): string | null {
  const lines = output.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.slice(-30).reverse().find((line) => TROUBLE.test(line)) ?? null;
}

////////////////////////////////////////////////////////////////////////////////
// HELPERS
////////////////////////////////////////////////////////////////////////////////

const rootOf = (options: { root?: string }) =>
  options.root ?? Deno.env.get('RUN_PROJECT') ?? Deno.cwd();

async function findProject(root: string, name: string): Promise<Project> {
  const project = (await discoverProjects(root)).find(
    (entry) => entry.name === name || entry.path.split('/').pop() === name
  );
  if (!project) throw new Error(`no project named '${name}' under ${root}`);
  return project;
}

/** The label of a project's workspace: its meta.json's, else its name */
const labelOf = (project: Project) => project.label ?? project.name;

/**
 * The open workspace that holds a project's dev routines; null when none is
 *
 * A `<project>-dev` workspace left by run 0.21.0 is the one read while it
 * exists: its watchers are the ones running.
 */
async function openDev(project: Project): Promise<{
  id: string;
  label: string;
  isLegacy: boolean;
  /** Whether the project's own workspace is open beside a legacy one */
  hasBoth: boolean;
  panes: MuxPane[];
} | null> {
  const { workspaces } = await readMuxState();
  const own = workspaces.find((entry) => entry.label === labelOf(project));
  const legacy = workspaces.find(
    (entry) => entry.label === legacyLabel(project.name)
  );
  const workspace = legacy ?? own;
  if (!workspace) return null;
  return {
    id: workspace.workspace_id,
    label: workspace.label,
    isLegacy: workspace === legacy,
    hasBoth: !!legacy && !!own,
    panes: await readMuxPanes(workspace.workspace_id),
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const list = (value?: string) =>
  (value ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);

////////////////////////////////////////////////////////////////////////////////
// STATUS
////////////////////////////////////////////////////////////////////////////////

/**
 * What one app's watcher is doing
 */
export interface DevStatus {
  app: string;
  routine: string;
  /** `running`, `stopped` (its tab is there, nothing runs) or `down` (no tab) */
  state: 'running' | 'stopped' | 'down';
  /** The last line of its output that looks like an error; null when none */
  trouble: string | null;
}

/**
 * Read what each background dev routine of a project is doing
 *
 * @param project - The project
 * @returns One entry per app that has a dev routine
 */
export async function readDev(project: Project): Promise<DevStatus[]> {
  const open = await openDev(project);
  return await Promise.all(
    devApps(project.routines).map(async (app) => {
      const pane = open ? devPaneOf(app, open.panes) : null;
      let trouble: string | null = null;
      if (pane) {
        try {
          trouble = troubleIn(await backend().read(pane.paneId));
        } catch {
          // Its output could not be read: the state alone is reported
        }
      }
      return {
        app: app.name,
        routine: app.routine,
        state: !pane ? 'down' : pane.isIdle ? 'stopped' : 'running',
        trouble,
      } as DevStatus;
    })
  );
}

////////////////////////////////////////////////////////////////////////////////
// COMMANDS
////////////////////////////////////////////////////////////////////////////////

async function upOne(
  project: Project,
  options: { profile?: string; only?: string; dryRun?: boolean }
): Promise<void> {
  const apps = devApps(project.routines, {
    profile: options.profile,
    only: list(options.only),
  });
  if (apps.length === 0) {
    throw new Error(
      `${project.name}: no pane names a dev or dev_keep routine` +
        (options.profile || options.only ? ' for that selection' : '')
    );
  }

  const mux = backend();
  if (!options.dryRun) await mux.ensureServer();
  let open = await openDev(project);
  const label = labelOf(project);

  console.log(
    chalk.green(`${options.dryRun ? 'dry run: ' : ''}${project.name}, background dev`) +
      chalk.gray(` · workspace ${label}`)
  );

  // A workspace of run 0.21.0 takes the project's name, watchers untouched
  if (open?.isLegacy) {
    if (open.hasBoth) {
      console.log(
        chalk.yellow(
          `  ! both ${label} and ${open.label} are open: the watchers of ${open.label} are used; close one of the two`
        )
      );
    } else {
      if (!options.dryRun) {
        await mux.renameWorkspace(open.id, label);
        for (const app of devApps(project.routines)) {
          const pane = devPaneOf(app, open.panes);
          if (pane && pane.name !== app.pane) {
            await mux.renamePane(pane.paneId, app.pane);
          }
        }
        open = await openDev(project);
      }
      console.log(chalk.gray(`  ↻ ${legacyLabel(project.name)} is now ${label}`));
    }
  }

  let workspaceId = open?.id ?? null;
  let panes = open?.panes ?? [];
  let autoTab: string | null = null;
  let created = 0;

  for (const app of apps) {
    const pane = devPaneOf(app, panes);

    if (pane && !pane.isIdle) {
      console.log(chalk.gray(`  = ${app.name}: already running`));
      continue;
    }
    if (!options.dryRun) {
      try {
        let paneId = pane?.paneId;
        if (!paneId) {
          if (!workspaceId) {
            const workspace = await mux.createWorkspace(label, project.path, {});
            workspaceId = workspace.id;
            autoTab = workspace.autoTab;
          }
          // Beside the panes its tab already has, or in a tab of its own
          const neighbour = panes.find((entry) => entry.tab === app.tab);
          paneId = neighbour
            ? await mux.split(neighbour.paneId, 'right', app.path, undefined, {})
            : (await mux.createTab(workspaceId, app.tab, app.path, {})).pane;
          await mux.renamePane(paneId, app.pane);
          created++;
          panes = await readMuxPanes(workspaceId);
        }
        await mux.type(paneId, `run routine ${app.routine}`);
      } catch (error: any) {
        console.log(chalk.red(`  ✗ ${app.name}: ${error?.message ?? error}`));
        continue;
      }
    }
    console.log(`  ${chalk.green('▶')} ${app.name}: ${app.routine}`);
  }

  // A new workspace comes with a tab of its own: close it once ours exist
  if (workspaceId && autoTab && created > 0) {
    await mux.closeTab(workspaceId, autoTab);
  }
}

async function up(
  name: string | undefined,
  options: {
    root?: string;
    profile?: string;
    only?: string;
    dryRun?: boolean;
    all?: boolean;
  }
): Promise<void> {
  if (!name && !options.all) throw new Error('name a project, or pass --all');
  if (name) return await upOne(await findProject(rootOf(options), name), options);

  // One after the other: each reads the workspaces the one before left
  const projects = (await discoverProjects(rootOf(options))).filter(
    (project) => devApps(project.routines, { profile: options.profile }).length > 0
  );
  for (const project of projects) await upOne(project, options);
}

async function down(
  name: string,
  options: { root?: string; only?: string; dryRun?: boolean }
): Promise<void> {
  const project = await findProject(rootOf(options), name);
  const open = await openDev(project);
  const all = devApps(project.routines);
  const held = all.flatMap((app) => {
    const pane = open ? devPaneOf(app, open.panes) : null;
    return pane ? [{ app, pane }] : [];
  });
  if (!open || held.length === 0) {
    console.log(chalk.gray(`${project.name}: no background dev running`));
    return;
  }

  const only = list(options.only);
  const wanted = held.filter(
    ({ app }) =>
      only.length === 0 ||
      only.includes(app.name) ||
      only.includes(app.tab) ||
      only.includes(app.pane)
  );
  if (wanted.length === 0) {
    throw new Error(
      `${project.name}: nothing named ${only.join(', ')} (running: ${held.map(({ app }) => app.name).join(', ')})`
    );
  }
  const mux = backend();

  for (const { app, pane } of wanted) {
    if (!options.dryRun && !pane.isIdle) await mux.interrupt(pane.paneId);
    console.log(`  ${chalk.yellow('■')} ${app.name}`);
  }
  if (options.dryRun) return;

  // Give each watcher time to stop on its own before its pane goes away
  for (let attempt = 0; attempt < 20; attempt++) {
    const now = await readMuxPanes(open.id);
    if (
      wanted.every(
        ({ pane }) => now.find((entry) => entry.paneId === pane.paneId)?.isIdle ?? true
      )
    ) {
      break;
    }
    await sleep(500);
  }

  // A workspace that holds nothing but dev panes is `run dev`'s own: it goes
  // away with them. One that holds anything else (a Claude tab, a shell)
  // stays, its dev panes idle
  const isDevOnly = open.panes.every((pane) =>
    held.some((entry) => entry.pane.paneId === pane.paneId)
  );
  if (isDevOnly && wanted.length === held.length) {
    await mux.closeWorkspace(open.id);
  } else if (isDevOnly) {
    // Leaving its shell closes the pane, and its tab with it
    for (const { pane } of wanted) await mux.type(pane.paneId, 'exit');
  }
  console.log(
    chalk.gray(
      (isDevOnly ? '' : `workspace ${open.label} stays open, its dev panes idle; `) +
        'the watchers are stopped; the pods stay in the cluster (--cleanup=false)'
    )
  );
}

async function status(
  name: string | undefined,
  options: { root?: string; json?: boolean }
): Promise<void> {
  const root = rootOf(options);
  const projects = name
    ? [await findProject(root, name)]
    : (await discoverProjects(root)).filter(
        (project) => devApps(project.routines).length > 0
      );
  const results = await Promise.all(
    projects.map(async (project) => ({
      project: project.name,
      apps: await readDev(project),
    }))
  );

  if (options.json) {
    console.log(JSON.stringify({ root, projects: results }, null, 2));
    return;
  }

  const mark = (entry: DevStatus) =>
    entry.state === 'running'
      ? entry.trouble
        ? chalk.red('● error  ')
        : chalk.green('● running')
      : entry.state === 'stopped'
        ? chalk.yellow('○ stopped')
        : chalk.gray('– down   ');

  if (name) {
    const { apps } = results[0];
    if (apps.length === 0) {
      console.log(chalk.yellow(`${name}: no pane names a dev or dev_keep routine`));
      return;
    }
    const width = Math.max(...apps.map((entry) => entry.app.length));
    for (const entry of apps) {
      console.log(
        `  ${mark(entry)}  ${entry.app.padEnd(width)}  ${entry.routine}` +
          (entry.trouble ? chalk.red(`  ${entry.trouble.slice(0, 80)}`) : '')
      );
    }
    return;
  }

  const width = Math.max(...results.map((entry) => entry.project.length), 0);
  for (const { project, apps } of results) {
    const running = apps.filter((entry) => entry.state === 'running').length;
    const troubled = apps.filter((entry) => entry.trouble).map((entry) => entry.app);
    const count = `${running}/${apps.length}`;
    console.log(
      `${project.padEnd(width)}  ` +
        (running === 0 ? chalk.gray(count) : running === apps.length ? chalk.green(count) : chalk.yellow(count)) +
        (troubled.length > 0 ? chalk.red(`  error: ${troubled.join(', ')}`) : '')
    );
  }
}

async function logs(
  name: string,
  app: string,
  options: { root?: string; follow?: boolean; lines?: string }
): Promise<void> {
  const project = await findProject(rootOf(options), name);
  const open = await openDev(project);
  const apps = devApps(project.routines);
  const wanted = apps.find(
    (entry) => entry.name === app || entry.tab === app || entry.pane === app
  );
  const pane = open && wanted ? devPaneOf(wanted, open.panes) : null;
  if (!pane) {
    throw new Error(
      `${project.name}: no background dev for '${app}' (its apps: ${apps.map((entry) => entry.name).join(', ')})`
    );
  }

  const count = Number(options.lines ?? 60);
  const read = async () =>
    (await backend().read(pane.paneId)).replace(/\s+$/, '').split('\n');

  let shown = await read();
  console.log(shown.slice(-count).join('\n'));

  // Following reads the pane again and prints what was added since
  while (options.follow) {
    await sleep(2000);
    const now = await read();
    const last = shown[shown.length - 1];
    const from = now.lastIndexOf(last);
    const added = from === -1 ? now.slice(-count) : now.slice(from + 1);
    if (added.length > 0) console.log(added.join('\n'));
    shown = now;
  }
}

////////////////////////////////////////////////////////////////////////////////
// MAIN ENTRY POINT
////////////////////////////////////////////////////////////////////////////////

export default function commandDev(program: any): void {
  const dev = program
    .command('dev')
    .description("a project's dev routines, running in the background");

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
    .command('up')
    .description(
      'start the dev routine of each app of a project in the background; what already runs is left as it is'
    )
    .argument('[project]', 'the project')
    .option('--all', 'every project that has dev routines')
    .option('--profile <name>', 'only the apps of this profile')
    .option('--only <apps>', 'only these apps, separated by commas')
    .option('--dry-run', 'show what would start without starting it')
    .option(...root)
    .action(guarded(up));

  dev
    .command('down')
    .description("stop a project's background dev routines; the pods stay in the cluster")
    .argument('<project>', 'the project')
    .option('--only <apps>', 'only these apps, separated by commas')
    .option('--dry-run', 'show what would stop without stopping it')
    .option(...root)
    .action(guarded(down));

  dev
    .command('status')
    .description('what the background dev routines are doing: of one project, or of all')
    .argument('[project]', 'the project (default: every project, one line each)')
    .option('--json', 'print it as JSON')
    .option(...root)
    .action(guarded(status));

  dev
    .command('logs')
    .description("print the output of one app's background dev routine")
    .argument('<project>', 'the project')
    .argument('<app>', 'the app, as `run dev status` names it')
    .option('--lines <n>', 'how many lines from the end (default: 60)')
    .option('--follow', 'keep printing what is added')
    .option(...root)
    .action(guarded(logs));
}
