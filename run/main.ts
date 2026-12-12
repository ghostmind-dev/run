/**
 * @fileoverview Main entry point for @ghostmind/run
 *
 * This module exposes the toolkit programmatically: the projects dashboard,
 * project workspaces and routines.
 *
 * @example
 * ```typescript
 * import { discoverProjects, readServerState } from "@ghostmind/run";
 *
 * // Every folder under the root whose meta.json has type "project"
 * const projects = await discoverProjects("/Volumes/Projects");
 *
 * // The workspaces open right now
 * const { workspaces } = await readServerState();
 * ```
 *
 * @module
 */

import { config } from 'npm:dotenv@16.4.5';
import { expand } from 'npm:dotenv-expand@11.0.6';

////////////////////////////////////////////////////////////////////////////////
// DOTEN
////////////////////////////////////////////////////////////////////////////////

expand(config({ override: true }));

////////////////////////////////////////////////////////////////////////////////
// STARTING PROGRAM
////////////////////////////////////////////////////////////////////////////////

export * from './lib/process.ts';
export * from './lib/workspace.ts';
export * from './lib/mux.ts';
export * from './lib/projects.tsx';
export * from './lib/routine.ts';
export * from './lib/runner.ts';
export * from './lib/sync.ts';

////////////////////////////////////////////////////////////////////////////////
// EXPORT UTILS
////////////////////////////////////////////////////////////////////////////////

export * from './utils/divers.ts';

////////////////////////////////////////////////////////////////////////////////
// THE END
////////////////////////////////////////////////////////////////////////////////
