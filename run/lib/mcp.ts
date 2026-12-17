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
const SKILLS = ['run', 'processes'];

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
  const { McpServer } = await import('npm:@modelcontextprotocol/server@2.4.0');
  const { serveStdio } = await import('npm:@modelcontextprotocol/server@2.4.0/stdio');
  const { memorySkillFiles, SkillsExtension } = await import(
    'npm:@modelcontextprotocol/server@2.4.0/ext/skills'
  );
  const { z } = await import('npm:zod@4.2.0');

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
          'Every project under the root: name, machine, status (here, open, closed), path, folder, org and repo, branch, changes (uncommitted files, commits to push or pull), running (its processes running out of how many, "3/8"), tags, groups, apps and processes. Ask this before reading folders. `view` narrows to a saved view.',
        inputSchema: z.object({ view: z.string().optional().describe('a saved view of the dashboard') }),
      },
      async ({ view }: { view?: string }) =>
        answer(await run(['projects', '--json', '--root', root, ...(view ? ['--view', view] : [])]))
    );

    server.registerTool(
      'process_status',
      {
        description:
          "What each long-running process of a project is doing, from the runner: state (running, exited, stopped, waiting, down), healthState (healthy, starting, unhealthy, none) and healthNote, restarts, since, lastOutput, trouble (a recent error line of its output: a hint, not a state) and its log file. Without `project`: one entry per project on this machine. `state` says whether it is up; `healthState` says whether it works, when it defines checks.",
        inputSchema: z.object({
          project: z.string().optional().describe('the project by name; none asks every project'),
        }),
      },
      async ({ project }: { project?: string }) =>
        answer(await run(['process', 'status', ...(project ? [project] : ['--all']), '--json', '--root', root]))
    );

    server.registerTool(
      'process_logs',
      {
        description:
          'The end of the output of one process of a project, or of all of them together in the order the lines came when `process` is left out. Read this before concluding that something is broken.',
        inputSchema: z.object({
          project: z.string().describe('the project by name'),
          process: z.string().optional().describe('one process; none reads them all together'),
          lines: z.number().int().min(1).max(2000).optional().describe('how many lines (default 80)'),
        }),
      },
      async ({ project, process: name, lines }: { project: string; process?: string; lines?: number }) =>
        answer(
          await run([
            'process', 'logs', project, ...(name ? [name] : []),
            '--lines', String(lines ?? 80), '--json', '--root', root,
          ])
        )
    );

    server.registerTool(
      'process_start',
      {
        description:
          "Start processes of ONE project in its runner; what already runs is left alone. With neither `only` nor `profile` it starts every automatic process of that project. There is no way to start every project from here. Start only when the person asked for processes to run. `dryRun` says what would start and starts nothing.",
        inputSchema: z.object({
          project: z.string().describe('the project by name'),
          only: z.array(z.string()).optional().describe('only these processes'),
          profile: z.string().optional().describe('only the processes of this profile'),
          dryRun: z.boolean().optional(),
        }),
      },
      async (args: { project: string; only?: string[]; profile?: string; dryRun?: boolean }) =>
        answer(
          await run([
            'process', 'start', args.project,
            ...(args.only?.length ? ['--only', args.only.join(',')] : []),
            ...(args.profile ? ['--profile', args.profile] : []),
            ...(args.dryRun ? ['--dry-run'] : []),
            '--root', root,
          ])
        )
    );

    server.registerTool(
      'process_stop',
      {
        description:
          'Stop processes of one project. With `only`, those processes; without it, all of them and its runner. A watcher started with --cleanup=false leaves its pods in the cluster. Stop only what the person asked to stop.',
        inputSchema: z.object({
          project: z.string().describe('the project by name'),
          only: z.array(z.string()).optional().describe('only these processes'),
        }),
      },
      async ({ project, only }: { project: string; only?: string[] }) =>
        answer(
          await run(['process', 'stop', project, ...(only?.length ? ['--only', only.join(',')] : []), '--root', root])
        )
    );

    server.registerTool(
      'process_restart',
      {
        description:
          'Stop then start the named processes of one project, from its meta.json as it is now. This is how a dev app is restarted (a pod that must read a new secret, a watcher gone stale): never with kubectl or a second skaffold.',
        inputSchema: z.object({
          project: z.string().describe('the project by name'),
          processes: z.array(z.string()).min(1).describe('the processes to restart'),
        }),
      },
      async ({ project, processes }: { project: string; processes: string[] }) =>
        answer(await run(['process', 'restart', project, ...processes, '--root', root]))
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
          `Run one routine of a folder's meta.json and return what it printed. For a routine that ends by itself (a test, a migration, a build, a check): it is ended after ${ROUTINE_MS / 1000} seconds. A routine that keeps running (dev, dev_keep, a watcher, a console) is a process: start it with process_start, never here.`,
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
                  output: `${routine} was still running after ${ROUTINE_MS / 1000} s and was left to end by itself: a routine that keeps running is a process`,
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
