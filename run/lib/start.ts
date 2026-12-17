/**
 * @fileoverview `run project`: the processes of the project of the current folder
 *
 * It opens the same interface as `run projects`, on the processes of the
 * project the command is run in: what runs, each log, start and stop. It
 * knows nothing of a terminal or a multiplexer: the processes live in the
 * runner (runner.ts), so it works in any terminal, on any machine.
 *
 * @module
 */

import { dirname } from 'node:path';
import chalk from 'npm:chalk@5.3.0';
import { getSrc } from '../utils/divers.ts';
import { discoverProjects, type Project } from './projects.tsx';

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
  program
    .command('project')
    .description(
      "the processes of the current folder's project: what runs, the logs, start and stop"
    )
    .allowExcessArguments(false)
    .action(async () => {
      try {
        const found = await currentProject();
        // The same interface as `run projects`, opened on this project's
        // processes: the list of projects is one key away
        const { openDashboard } = await import('./projects.tsx');
        await openDashboard(dirname(found.path), {}, found);
        Deno.exit(0);
      } catch (error: any) {
        console.error(chalk.red(`❌ ${error?.message ?? error}`));
        Deno.exit(1);
      }
    });
}

////////////////////////////////////////////////////////////////////////////////
// THE END
////////////////////////////////////////////////////////////////////////////////
