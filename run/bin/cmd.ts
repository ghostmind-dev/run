#!/usr/bin/env -S deno run --allow-all

/**
 * @fileoverview CLI entry point for @ghostmind/run
 *
 * This module provides the command-line interface for the @ghostmind/run toolkit,
 * allowing users to run routines and manage project workspaces from the terminal.
 *
 * @example
 * ```bash
 * # Open the workspace defined in meta.json
 * run workspace init <label> --all
 *
 * # Run a routine from meta.json
 * run routine test
 *
 * # Show version
 * run --version
 * ```
 *
 * @module
 */

import { $ } from 'npm:zx@8.1.0';
import { Command } from 'npm:commander@12.1.0';
import { globalMetaFolder, setSecretsOnLocal } from '../utils/divers.ts';
import { argv } from 'node:process';
import { existsSync } from 'node:fs';
import denoJson from '../../deno.json' with { type: 'json' };
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

////////////////////////////////////////////////////////////////////////////////
// VERBOSE BY DEFAULT
////////////////////////////////////////////////////////////////////////////////

$.verbose = false;

////////////////////////////////////////////////////////////////////////////////
// STARTING PROGRAM
////////////////////////////////////////////////////////////////////////////////

const program = new Command();

////////////////////////////////////////////////////////////////////////////////
// VERSION FLAG
////////////////////////////////////////////////////////////////////////////////

// The version is the package's own: imported, so it reads the same whether
// run from a checkout or installed from JSR
const getVersion = () => denoJson.version ?? 'unknown';

program.version(
  `@ghostmind/run v${getVersion()}`,
  '-v, --version',
  'show version information'
);

////////////////////////////////////////////////////////////////////////////////
// COMMAND
////////////////////////////////////////////////////////////////////////////////

import commandMcp from '../lib/mcp.ts';
import commandProcess from '../lib/process.ts';
import commandWorkspace from '../lib/workspace.ts';
import commandPlugins from '../lib/plugins.tsx';
import commandProjects from '../lib/projects.tsx';
import commandRoutine from '../lib/routine.ts';
import commandStart from '../lib/start.ts';
import commandSync from '../lib/sync.ts';
import commandUpgrade from '../lib/upgrade.ts';

////////////////////////////////////////////////////////////////////////////////
// MAIN ENTRY POINT
////////////////////////////////////////////////////////////////////////////////

const run = program.name('run');

////////////////////////////////////////////////////////////////////////////////
// MAIN ENTRY POINT
////////////////////////////////////////////////////////////////////////////////

program
  .option('-c, --cible <env context>', 'target environment context')
  .option('-e, --env <env path>', 'path to load env variables from')
  .option('-p, --path <path>', 'run the script from a specific path')
  .option('-g, --global', "use ~/.config/run/meta.json instead of the folder's")
  .hook('preAction', async (thisCommand: any) => {
    const { path, global, cible, env: envPath } = thisCommand.opts();

    if (path) {
      Deno.chdir(path);
    }

    // The machine's own meta.json stands in for the folder's, for every command
    if (global) {
      const folder = globalMetaFolder();
      if (!existsSync(join(folder, 'meta.json'))) {
        console.error(`No global meta.json: create ${folder}/meta.json`);
        Deno.exit(1);
      }
      Deno.chdir(folder);
    }

    if (cible || envPath) {
      deprecationWarning("'-c/--cible' and '-e/--env' env injection");
    }

    // A varlock app (.env.schema) resolves its own env; loading .env files here
    // would fail without .env.base, or override its secrets with raw pointers.
    const isVarlockApp = existsSync(join(Deno.cwd(), '.env.schema'));

    if (
      !isVarlockApp &&
      !Deno.env.get('GITHUB_ACTIONS') &&
      Deno.env.get('CUSTOM_STATUS') !== 'in_progress'
    ) {
      await setSecretsOnLocal(cible || 'local', envPath);
      Deno.env.set('ENV', cible || 'local');
    }
  });

////////////////////////////////////////////////////////////////////////////////
// DEPRECATIONS
////////////////////////////////////////////////////////////////////////////////

// The .env loading behind -c/--cible and -e/--env is the last legacy piece:
// apps on varlock (.env.schema) never use it. The warning goes to stderr only.
function deprecationWarning(what: string) {
  if (Deno.env.get('RUN_NO_DEPRECATION') === '1') return;
  console.error(`[run] DEPRECATED: ${what} will be removed; see system skill`);
}

////////////////////////////////////////////////////////////////////////////////
// COMMANDS
////////////////////////////////////////////////////////////////////////////////

commandMcp(program);
await commandProcess(program);
await commandWorkspace(program);
await commandPlugins(program);
await commandProjects(program);
await commandRoutine(program);
await commandStart(program);
await commandSync(program);
await commandUpgrade(program);

////////////////////////////////////////////////////////////////////////////////
// PROGRAM EXIT
////////////////////////////////////////////////////////////////////////////////

program.exitOverride();

////////////////////////////////////////////////////////////////////////////////
// PARSING ARGUMENTS
////////////////////////////////////////////////////////////////////////////////

try {
  if (argv.length === 2) {
    console.error('No command provided');
    console.log(program.helpInformation());
    Deno.exit(0);
  }

  if (argv.length === 3 && argv[2] === '--help') {
    console.log(program.helpInformation());
    Deno.exit(0);
  }

  await program.parseAsync(argv);
} catch (err: any) {
  // commander has already printed its own output (--version, --help, a usage
  // error) and only reports the exit code here
  if (typeof err?.code === 'string' && err.code.startsWith('commander.')) {
    Deno.exit(err.exitCode ?? 1);
  }
  console.error(err);
  Deno.exit(1);
}

////////////////////////////////////////////////////////////////////////////////
// THE END
////////////////////////////////////////////////////////////////////////////////
