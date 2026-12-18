/**
 * @fileoverview `run mcp`: the same commands, for an agent, over stdio
 *
 * An agent that has this server asks and acts through tools in place of
 * shell commands, and gets `run`'s skills from the same place, so they are
 * never older than the `run` that is installed. Nothing listens on a port:
 * the agent starts `run mcp` itself and talks to it over stdin and stdout.
 *
 * Every tool runs the `run` command it stands for and returns what it
 * printed. There is one code path: what a tool does is what the command does.
 *
 * @module
 */

import { stdin } from 'node:process';
import { runSelf } from './projects.tsx';

/** The skills served, by the folder that holds each one's SKILL.md */
const SKILLS = ['run'];

// Loaded only by `run mcp`, and named in a way that is not resolved when any
// other command starts: an installed `run` asked the npm registry on every call
const SDK: string = ['npm:', '@modelcontextprotocol/server@2.4.0'].join('');
const ZOD: string = ['npm:', 'zod@4.2.0'].join('');

/** A routine run through a tool ends by itself, or is ended after this long */
const ROUTINE_MS = 120_000;

/**
 * Read the skills that ship with this `run`, from where it was installed: a
 * folder for a checkout, an address for a release
 *
 * @returns Each file's text by its path, `<skill>/SKILL.md`
 */
async function readSkills(): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const name of SKILLS) {
    const at = new URL(`../../plugin/skills/${name}/SKILL.md`, import.meta.url);
    try {
      files[`${name}/SKILL.md`] =
        at.protocol === 'file:'
          ? await Deno.readTextFile(at)
          : await (await fetch(at)).text();
    } catch {
      // A skill that cannot be read is left out: the tools still work
    }
  }
  return files;
}

/**
 * Serve MCP over stdio until the agent closes it
 *
 * @param root - Folder whose sub-folders are the projects
 */
export async function serveMcp(root: string): Promise<void> {
  const { McpServer } = await import(`${SDK}`);
  const { serveStdio } = await import(`${SDK}/stdio`);
  const { memorySkillFiles, SkillsExtension } = await import(
    `${SDK}/ext/skills`
  );
  const { z } = await import(`${ZOD}`);

  const version: string = JSON.parse(
    await (async () => {
      const at = new URL('../../deno.json', import.meta.url);
      try {
        return at.protocol === 'file:' ? await Deno.readTextFile(at) : await (await fetch(at)).text();
      } catch {
        return '{"version":"0.0.0"}';
      }
    })()
  ).version;

  const skills = await SkillsExtension.load(memorySkillFiles(await readSkills()));

  // What a command printed, as the tool's answer; a failure is said as one
  const answer = (result: { isOk: boolean; output: string; stdout: string }) => ({
    content: [{ type: 'text' as const, text: (result.isOk ? result.stdout : result.output).trim() || 'done' }],
    isError: !result.isOk,
  });
  const run = (args: string[]) => runSelf(args, root);

  serveStdio(() => {
    const server = new McpServer({ name: 'run', version }, { capabilities: { tools: {} } });
    skills.attach(server);

    server.registerTool(
      'projects_list',
      {
        description:
          'Every project under the root: name, machine, status (here, open, closed: whether its Rex session is open), its session label, path, folder, org and repo, branch, changes (uncommitted files, commits to push or pull), tags, groups, apps, the routines its panes name, its tabs and its open session. Ask this before reading folders. `view` narrows to a saved view.',
        inputSchema: z.object({ view: z.string().optional().describe('a saved view of the dashboard') }),
      },
      async ({ view }: { view?: string }) =>
        answer(await run(['projects', '--json', '--root', root, ...(view ? ['--view', view] : [])]))
    );

    server.registerTool(
      'session_status',
      {
        description:
          "What runs in a project's Rex session: each pane that names a routine, with its tab, its profiles, and its state (running, idle, not open) and the command it runs now. `isOpen` false: the session is not open, nothing runs in it. Read this before starting anything.",
        inputSchema: z.object({ project: z.string().describe('the project, or its session, by name') }),
      },
      async ({ project }: { project: string }) =>
        answer(await run(['session', 'status', project, '--json']))
    );

    server.registerTool(
      'session_open',
      {
        description:
          "Open a project's Rex session: every tab and pane its meta.json files describe, with nothing started. Tabs that exist are left as they are. The person is not moved to it.",
        inputSchema: z.object({ project: z.string().describe('the project, or its session, by name') }),
      },
      async ({ project }: { project: string }) =>
        answer(await run(['session', 'init', project, '--all', '--no-focus']))
    );

    server.registerTool(
      'session_start',
      {
        description:
          "Type the routines of a project's panes into them, in its Rex session: the routines of one profile, or all of them without one. Only idle panes are typed into; a pane that already runs something is left as it is, so nothing runs twice. The session is opened first when it is not. Start only what the person asked to run. `dryRun` says what would start and types nothing.",
        inputSchema: z.object({
          project: z.string().describe('the project, or its session, by name'),
          profile: z.string().optional().describe('only the routines of this profile'),
          dryRun: z.boolean().optional(),
        }),
      },
      async (args: { project: string; profile?: string; dryRun?: boolean }) =>
        answer(
          await run([
            'session', 'start', args.project,
            ...(args.profile ? [args.profile] : []),
            ...(args.dryRun ? ['--dry-run'] : []),
          ])
        )
    );

    server.registerTool(
      'routine_list',
      {
        description:
          "The routines a folder's meta.json defines, by name, with the command each one runs. `path` is a project's or an app's folder, as projects_list gives it.",
        inputSchema: z.object({ path: z.string().describe('absolute path of the folder holding the meta.json') }),
      },
      async ({ path }: { path: string }) => {
        try {
          const meta = JSON.parse(await Deno.readTextFile(`${path.replace(/\/+$/, '')}/meta.json`));
          return { content: [{ type: 'text' as const, text: JSON.stringify(meta.routines ?? {}, null, 2) }] };
        } catch (error: any) {
          return {
            content: [{ type: 'text' as const, text: `no meta.json read in ${path}: ${error?.message ?? error}` }],
            isError: true,
          };
        }
      }
    );

    server.registerTool(
      'routine_run',
      {
        description:
          `Run one routine of a folder's meta.json and return what it printed. For a routine that ends by itself (a test, a migration, a build, a check): it is ended after ${ROUTINE_MS / 1000} seconds. A routine that keeps running (dev, dev_keep, a watcher, a console) belongs in its pane: start it with session_start, never here.`,
        inputSchema: z.object({
          path: z.string().describe('absolute path of the folder holding the meta.json'),
          routine: z.string().describe('the name of the routine'),
        }),
      },
      async ({ path, routine }: { path: string; routine: string }) => {
        const result = await Promise.race([
          runSelf(['routine', routine], path),
          new Promise<{ isOk: boolean; output: string; stdout: string }>((resolve) =>
            setTimeout(
              () =>
                resolve({
                  isOk: false,
                  output: `${routine} was still running after ${ROUTINE_MS / 1000} s and was left to end by itself: a routine that keeps running belongs in its pane`,
                  stdout: '',
                }),
              ROUTINE_MS
            )
          ),
        ]);
        return answer({ ...result, stdout: result.output });
      }
    );

    server.registerTool(
      'sync',
      {
        description:
          'Compare projects with their git remotes. Default: fetch every project (or the one named) and fast-forward the ones that are clean, run nothing and are only behind; everything else is left and reported. `dryRun` fetches and says what it would pull. `done` changes nothing: it lists what is not on the remote (uncommitted files, commits not pushed).',
        inputSchema: z.object({
          project: z.string().optional().describe('one project by name; none takes them all'),
          dryRun: z.boolean().optional(),
          done: z.boolean().optional(),
        }),
      },
      async ({ project, dryRun, done }: { project?: string; dryRun?: boolean; done?: boolean }) =>
        answer(
          await run([
            'sync', ...(project ? [project] : []),
            ...(dryRun ? ['--dry-run'] : []), ...(done ? ['--done'] : []),
            '--json', '--root', root,
          ])
        )
    );

    return server;
  });

  // The server lives as long as the agent keeps stdin open
  await new Promise<void>((resolve) => {
    const end = () => resolve();
    Deno.addSignalListener('SIGTERM', end);
    Deno.addSignalListener('SIGINT', end);
    // The agent closing its end is how a stdio server is told to stop
    stdin.on('end', end);
    stdin.on('close', end);
  });
}

////////////////////////////////////////////////////////////////////////////////
// MAIN ENTRY POINT
////////////////////////////////////////////////////////////////////////////////

export default function commandMcp(program: any): void {
  program
    .command('mcp')
    .description(
      'serve run to an agent over stdio (MCP): the same commands as tools, and its skills'
    )
    .option(
      '--root <path>',
      'folder holding the projects (default: $RUN_PROJECT, else the current folder)'
    )
    .action(async (options: { root?: string }) => {
      await serveMcp(options.root ?? Deno.env.get('RUN_PROJECT') ?? Deno.cwd());
      Deno.exit(0);
    });
}

////////////////////////////////////////////////////////////////////////////////
// THE END
////////////////////////////////////////////////////////////////////////////////
