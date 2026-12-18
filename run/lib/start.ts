/**
 * @fileoverview `run project`: the Rex session of the project of the current folder
 *
 * `run project` builds the project's session when it is not open (every tab
 * and pane its meta.json files describe, nothing started), then opens the same
 * interface as `run projects` on that project's panes: what each one runs,
 * and its routines to start in it. The list of projects is one key away.
 *
 * `run project start [profile]` types the routines of one profile (all of
 * them without one) into their idle panes; `run project status` says what
 * each pane that names a routine runs now. Both are `run session start` and
 * `run session status` for the current folder's project.
 *
 * @module
 */

import { dirname } from 'node:path';
import chalk from 'npm:chalk@5.3.0';
import { getSrc } from '../utils/divers.ts';
import { registerPaneCommands } from './panes.ts';
import {
  discoverProjects,
  readServerState,
  runSelf,
  type Project,
} from './projects.tsx';

/**
 * The project the current folder belongs to
 */
async function currentProject(): Promise<Project> {
  const root = await getSrc();
  const project = (await discoverProjects(root)).find(
    (entry) => entry.path === root
  );
  if (!project) {
    throw new Error(`no project here: no meta.json with "type": "project" above ${Deno.cwd()}`);
  }
  return project;
}

////////////////////////////////////////////////////////////////////////////////
// MAIN ENTRY POINT
////////////////////////////////////////////////////////////////////////////////

export default function commandStart(program: any): void {
  // `run project` is one project, the one of the current folder;
  // `run projects` is every project at once
  const group = program
    .command('project')
    .description(
      "the current folder's project: open its Rex session, see its panes, start their routines"
    )
    .action(async () => {
      try {
        const found = await currentProject();
        if (!found.label) {
          throw new Error(`${found.name} defines no session: its meta.json has no "rex" block`);
        }
        // Every tab it needs, nothing started: the routines are chosen on the next screen
        const server = await readServerState();
        if (!server.workspaces.some((entry) => entry.label === found.label)) {
          console.log(chalk.gray(`opening the ${found.label} session...`));
          const init = await runSelf(
            ['session', 'init', found.label, '--all', '--no-focus'],
            found.path
          );
          if (!init.isOk) throw new Error(init.output.trim().split('\n').pop());
        }
        const { openDashboard } = await import('./projects.tsx');
        await openDashboard(dirname(found.path), {}, found);
        Deno.exit(0);
      } catch (error: any) {
        console.error(chalk.red(`❌ ${error?.message ?? error}`));
        Deno.exit(1);
      }
    });
  // start [profile] and status, for this folder's project
  registerPaneCommands(group, true);
}

////////////////////////////////////////////////////////////////////////////////
// THE END
////////////////////////////////////////////////////////////////////////////////
