/**
 * @fileoverview The multiplexer behind a project's workspace: Rex
 *
 * `run` builds one workspace per project out of the tabs and panes its
 * meta.json files describe. Rex holds that workspace:
 *
 * | run       | Rex     |
 * | --------- | ------- |
 * | workspace | session |
 * | tab       | window  |
 * | pane      | block   |
 *
 * This module is the only place that talks to it. It reads a meta.json's
 * workspaces (`workspacesOf`) and gives the rest of `run` one set of
 * operations (`backend`) and one shape of state (`readMuxState`,
 * `readMuxPanes`), so that what holds the workspace can change without the
 * rest of `run` knowing.
 *
 * @module
 */

////////////////////////////////////////////////////////////////////////////////
// WORKSPACES OF A META.JSON
////////////////////////////////////////////////////////////////////////////////

/**
 * The workspaces a meta.json defines, under its `rex` key
 */
export function workspacesOf(meta: any): any[] {
  // `sessions` is the name in Rex; `workspaces` is the earlier one, still read
  const own = meta?.rex?.sessions ?? meta?.rex?.workspaces;
  return Array.isArray(own) ? own : [];
}

////////////////////////////////////////////////////////////////////////////////
// RUNNING THE CLIS
////////////////////////////////////////////////////////////////////////////////

interface Output {
  isOk: boolean;
  stdout: string;
  output: string;
}

async function exec(command: string, args: string[]): Promise<Output> {
  try {
    const { success, stdout, stderr } = await new Deno.Command(command, {
      args,
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
      env: { NO_COLOR: '1' },
    }).output();
    const decoder = new TextDecoder();
    const out = decoder.decode(stdout);
    return {
      isOk: success,
      stdout: out,
      output: (out + decoder.decode(stderr)).trim(),
    };
  } catch (error) {
    return { isOk: false, stdout: '', output: String(error) };
  }
}

/** The arguments that send a rex command to a saved host's server */
function onHost(host: string | null | undefined, args: string[]): string[] {
  return host ? ['-S', host, ...args] : args;
}

/** A rex command's JSON answer; throws when rex refuses */
async function rexJson(args: string[]): Promise<any> {
  const { isOk, stdout, output } = await exec('rex', args);
  if (!isOk) throw new Error(output || `rex ${args.join(' ')} failed`);
  const text = stdout.trim();
  return text ? JSON.parse(text) : null;
}

/** A rex command whose answer does not matter; throws when rex refuses */
async function rexDo(args: string[]): Promise<void> {
  const { isOk, output } = await exec('rex', args);
  if (!isOk) throw new Error(output || `rex ${args.join(' ')} failed`);
}

function parsed(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

////////////////////////////////////////////////////////////////////////////////
// BUILDING A WORKSPACE
////////////////////////////////////////////////////////////////////////////////

/**
 * An open workspace, as the multiplexer lists it
 */
export interface OpenWorkspace {
  id: string;
  label: string;
  tabCount: number;
  paneCount: number;
}

/**
 * What `run` asks of a multiplexer to build, show and close a workspace
 */
export interface Backend {
  /** Start the server when it is not running */
  ensureServer(): Promise<void>;
  /** The open workspaces; throws when the server is not running */
  list(): Promise<OpenWorkspace[]>;
  /** The id of the workspace on screen, when the multiplexer can tell */
  focusedId(): Promise<string | null>;
  /** A new workspace; `autoTab` is the tab it came with, to close later */
  createWorkspace(
    label: string,
    cwd: string,
    env: Record<string, string>
  ): Promise<{ id: string; autoTab: string | null }>;
  tabLabels(workspace: string): Promise<string[]>;
  /** A new tab with one pane, without moving the focus */
  createTab(
    workspace: string,
    label: string,
    cwd: string,
    env: Record<string, string>
  ): Promise<{ tab: string; pane: string }>;
  /**
   * Split a pane; `kept` is the fraction the original pane keeps (default
   * half). Returns the new pane.
   */
  split(
    pane: string,
    direction: 'right' | 'down',
    cwd: string,
    kept: number | undefined,
    env: Record<string, string>
  ): Promise<string>;
  renamePane(pane: string, name: string): Promise<void>;
  zoomPane(pane: string): Promise<void>;
  focusPane(pane: string): Promise<void>;
  /** Type a command into a pane's shell and press Return */
  type(pane: string, command: string, machine?: string | null): Promise<void>;
  focusTab(workspace: string, tab: string): Promise<void>;
  closeTab(workspace: string, tab: string): Promise<void>;
  focusWorkspace(workspace: string): Promise<void>;
  closeWorkspace(workspace: string, machine?: string | null): Promise<void>;
  /** Give a workspace another label */
  renameWorkspace(workspace: string, label: string): Promise<void>;
  /** The text of a pane: its screen and what scrolled off it */
  read(pane: string): Promise<string>;
  /** Press Ctrl-C in a pane */
  interrupt(pane: string): Promise<void>;
}

const envArgs = (env: Record<string, string>) =>
  Object.entries(env).flatMap(([key, value]) => ['--env', `${key}=${value}`]);

// Rex finds a block from its full id alone: the id also names its session,
// so `-s <block>` keeps a command off the session this terminal is in
const rexBackend: Backend = {
  // `rex` starts its own server when none answers
  async ensureServer() {},

  async list() {
    const { sessions } = await rexJson(['--autostart=false', 'ls', '--json']);
    return await Promise.all(
      (sessions ?? []).map(async (session: any) => {
        const windows = await rexWindows(session.session_id);
        return {
          id: session.session_id,
          label: session.label ?? '',
          tabCount: windows.length,
          paneCount: windows.reduce(
            (count, window) => count + window.blocks.length,
            0
          ),
        };
      })
    );
  },

  // Which session an app shows is the app's own business: the server does
  // not say, and `--focus=false` never moves it anyway
  // deno-lint-ignore require-await
  async focusedId() {
    return null;
  },

  async createWorkspace(label, cwd, env) {
    const created = await rexJson([
      'new',
      label,
      '--cwd',
      cwd,
      ...envArgs(env),
      '--json',
    ]);
    return {
      id: created.session_id,
      autoTab: created.initial_windows?.[0]?.window_id ?? null,
    };
  },

  async tabLabels(workspace) {
    return (await rexWindows(workspace)).map((window) => window.label);
  },

  async createTab(workspace, label, cwd, env) {
    const created = await rexJson([
      'window',
      'new',
      '-s',
      workspace,
      label,
      '--cwd',
      cwd,
      '--focus=false',
      ...envArgs(env),
      '--json',
    ]);
    return { tab: created.window_id, pane: created.block_ids[0] };
  },

  async split(pane, direction, cwd, kept, env) {
    // Rex's ratio is the share of the new pane, in percent
    const share = Math.round((1 - (kept ?? 0.5)) * 100);
    const created = await rexJson([
      'split',
      '-s',
      pane,
      '-b',
      pane,
      `--split=${direction === 'down' ? 'below' : 'right'}`,
      '--ratio',
      String(Math.min(Math.max(share, 1), 99)),
      '--cwd',
      cwd,
      '--focus=false',
      ...envArgs(env),
      '--json',
    ]);
    return created.block_ids[0];
  },

  async renamePane(pane, name) {
    await rexDo(['block', 'rename', '-s', pane, pane, name]);
  },

  async zoomPane(pane) {
    await rexDo(['zoom', '-s', pane, '-b', pane, '--on']);
  },

  async focusPane(pane) {
    await rexDo(['focus', '-s', pane, pane]);
  },

  async type(pane, command, machine = null) {
    await rexDo(onHost(machine, ['send', '-s', pane, '-b', pane, command]));
    await rexDo(onHost(machine, ['send-key', '-s', pane, '-b', pane, 'enter']));
  },

  async focusTab(workspace, tab) {
    await rexDo(['focus', '-s', workspace, tab]);
  },

  async closeTab(workspace, tab) {
    await rexDo(['window', 'close', '-s', workspace, tab]);
  },

  // Showing a session is an action of the Rex app, not of the server
  async focusWorkspace(workspace) {
    await rexDo(['do', 'session.select', `session_id=${workspace}`]);
  },

  async closeWorkspace(workspace, machine = null) {
    await rexDo(onHost(machine, ['kill', workspace]));
  },

  async renameWorkspace(workspace, label) {
    await rexDo(['session', 'rename', workspace, label]);
  },

  async read(pane) {
    const { isOk, stdout, output } = await exec('rex', [
      'capture', '-s', pane, '-b', pane, '--trim',
    ]);
    if (!isOk) throw new Error(output);
    return stdout;
  },

  async interrupt(pane) {
    await rexDo(['send-key', '-s', pane, '-b', pane, 'ctrl+c']);
  },
};

/**
 * The operations of the multiplexer
 */
export function backend(): Backend {
  return rexBackend;
}

////////////////////////////////////////////////////////////////////////////////
// OTHER MACHINES
////////////////////////////////////////////////////////////////////////////////

/**
 * Another machine Rex has saved: `label` names it to Rex, `target` is what
 * `ssh` takes to reach it
 */
export interface MuxMachine {
  label: string;
  target: string;
}

/**
 * The machines Rex has saved: its hosts reached over SSH (`rex hosts add`)
 */
export async function readMuxMachines(): Promise<MuxMachine[]> {
  const { isOk, stdout } = await exec('rex', [
    '--autostart=false',
    'hosts',
    'list',
    '--json',
  ]);
  if (!isOk) return [];
  return (parsed(stdout)?.hosts ?? []).flatMap((entry: any) => {
    const endpoint = (entry.host?.endpoints ?? []).find((address: string) =>
      address.startsWith('ssh://')
    );
    return entry.host?.label && endpoint
      ? [{ label: entry.host.label, target: endpoint.slice('ssh://'.length) }]
      : [];
  });
}

////////////////////////////////////////////////////////////////////////////////
// READING REX
////////////////////////////////////////////////////////////////////////////////

interface RexWindow {
  id: string;
  label: string;
  blocks: { id: string; label: string }[];
}

/** The windows of a Rex session, each with its terminal blocks */
/**
 * A tab's label without the icon `run` puts before it: the label is how a tab
 * is matched to its meta.json, so the icon can change without breaking that
 *
 * @param label - The label as Rex shows it, such as `🌐 ui`
 * @returns The label as meta.json writes it, such as `ui`
 */
export function bareLabel(label: string): string {
  return label.replace(/^[^\p{L}\p{N}\s]+\s+/u, '');
}

async function rexWindows(
  session: string,
  host: string | null = null
): Promise<RexWindow[]> {
  const view = await rexJson(
    onHost(host, ['--autostart=false', 'window', 'ls', '-s', session, '--json'])
  );
  return (view?.windows ?? []).map((window: any) => ({
    id: window.window_id,
    label: bareLabel(window.label ?? ''),
    blocks: (window.layers ?? [])
      .flatMap((layer: any) => layer.blocks ?? [])
      .filter((block: any) => block.flavor === 'com.superlogical.terminal.shell')
      .map((block: any) => ({ id: block.block_id, label: block.label ?? '-' })),
  }));
}

/** A method of a Rex terminal block; null when the block does not answer */
async function rexBlock(
  block: string,
  method: string,
  host: string | null = null
): Promise<any> {
  const { isOk, stdout } = await exec(
    'rex',
    onHost(host, ['--autostart=false', 'block', 'call', '-s', block, '-b', block, method])
  );
  return isOk ? parsed(stdout) : null;
}

/** The coding agent a Rex block reports through the program status protocol */
async function rexAgent(
  block: string,
  host: string | null = null
): Promise<{ kind: string; status: string } | null> {
  // One connection to the server per block: a dashboard that asked on every
  // beat made twenty a second. An answer is kept for a while, longer for
  // another host, and not all answers expire on the same beat.
  const key = `${host ?? ''}|${block}`;
  const kept = agentCache.get(key);
  if (kept && kept.until > Date.now()) return kept.agent;
  const record = (await rexBlock(block, 'program_status', host))?.records?.[0];
  const agent = record?.app
    ? { kind: record.app as string, status: (record.state ?? 'unknown') as string }
    : null;
  const life = host ? AGENT_LIFE_REMOTE_MS : AGENT_LIFE_MS;
  agentCache.set(key, { agent, until: Date.now() + life * (1 + Math.random() / 2) });
  if (agentCache.size > 2000) {
    for (const [name, entry] of agentCache) {
      if (entry.until <= Date.now()) agentCache.delete(name);
    }
  }
  return agent;
}

// How long what a block says of its agent is believed
const AGENT_LIFE_MS = 20_000;
const AGENT_LIFE_REMOTE_MS = 60_000;
const agentCache = new Map<
  string,
  { agent: { kind: string; status: string } | null; until: number }
>();

const SHELL = /^-?(zsh|bash|fish|sh|dash|ksh|nu)$/;

////////////////////////////////////////////////////////////////////////////////
// STATE
////////////////////////////////////////////////////////////////////////////////

/**
 * An open workspace with its agents: a Rex session
 */
export interface MuxWorkspace {
  workspace_id: string;
  label: string;
  number: number;
  tab_count: number;
  pane_count: number;
  agent_status: string;
  focused: boolean;
  /** The coding agents in its panes, each with its own state */
  agents: { kind: string; status: string }[];
}

/**
 * The state of the multiplexer's server
 */
export interface MuxState {
  isRunning: boolean;
  workspaces: MuxWorkspace[];
}

/**
 * A pane of an open workspace, before `run` matches it to a routine
 */
export interface MuxPane {
  paneId: string;
  /** The label of its tab */
  tab: string;
  name: string;
  cwd: string;
  /** True when nothing but the shell is in the foreground */
  isIdle: boolean;
  /** The coding agent in it, when there is one */
  agent: string | null;
  agentStatus: string;
  /** The command line in the foreground; empty when idle */
  cmdline: string;
}

let ownId: string | null | undefined;

/**
 * The id of the workspace this terminal is in; null outside the multiplexer
 */
export function ownWorkspaceId(): string | null {
  if (ownId !== undefined) return ownId;
  let found: string | null = null;
  if (Deno.env.get('REX_BLOCK')) {
    try {
      const { success, stdout } = new Deno.Command('rex', {
        args: ['--autostart=false', 'whoami', '--json'],
        stdin: 'null',
        stdout: 'piped',
        stderr: 'null',
      }).outputSync();
      if (success) {
        found = parsed(new TextDecoder().decode(stdout))?.session_id ?? null;
      }
    } catch {
      // No rex here: no workspace of its own
    }
  }
  ownId = found;
  return found;
}

/**
 * Read the open workspaces, here or on a saved host (reached with `rex -S`)
 *
 * @param machine - The host of `rex hosts` to read; null for this machine
 * @returns Whether the server answers, and what is open in it
 */
export async function readMuxState(
  machine: string | null = null
): Promise<MuxState> {
  try {
    const { sessions } = await rexJson(
      onHost(machine, ['--autostart=false', 'ls', '--json'])
    );
    // A session of another host is never the one this terminal is in
    const own = machine ? null : ownWorkspaceId();
    const workspaces = await Promise.all(
      (sessions ?? []).map(async (session: any, index: number) => {
        const windows = await rexWindows(session.session_id, machine);
        const blocks = windows.flatMap((window) => window.blocks);
        const agents = (
          await Promise.all(blocks.map((block) => rexAgent(block.id, machine)))
        ).filter((agent) => agent !== null);
        return {
          workspace_id: session.session_id,
          label: session.label ?? '',
          number: index + 1,
          tab_count: windows.length,
          pane_count: blocks.length,
          agent_status: '',
          // The session on screen is not the server's to know; the one this
          // terminal is in is the one being looked at
          focused: session.session_id === own,
          agents,
        };
      })
    );
    return { isRunning: true, workspaces };
  } catch {
    return { isRunning: false, workspaces: [] };
  }
}

/**
 * Read what every pane of an open workspace is doing
 *
 * @param workspaceId - The workspace
 * @param machine - The host it is on; null for this one
 * @returns One entry per pane, in the multiplexer's order
 */
export async function readMuxPanes(
  workspaceId: string,
  machine: string | null = null
): Promise<MuxPane[]> {
  let windows: RexWindow[] = [];
  try {
    windows = await rexWindows(workspaceId, machine);
  } catch {
    return [];
  }
  return await Promise.all(
    windows.flatMap((window) =>
      window.blocks.map(async (block) => {
        const [process, agent] = await Promise.all([
          rexBlock(block.id, 'process', machine),
          rexAgent(block.id, machine),
        ]);
        const foreground = process?.foreground ?? {};
        // Idle is the login shell itself in the foreground: one ancestor at
        // most (`login`), where a command it started has the shell above it
        const isIdle =
          !process?.foreground ||
          (SHELL.test(foreground.argv0 ?? foreground.name ?? '') &&
            (process.ancestors ?? []).length <= 1);
        // Rex gives the program's name; `ps` gives the line as it was typed
        // (on this machine only: the pid of another host means nothing here)
        const line =
          isIdle || machine
            ? ''
            : (await exec('ps', ['-o', 'command=', '-p', String(foreground.pid)]))
                .stdout.trim();
        return {
          paneId: block.id,
          tab: window.label,
          name: block.label,
          cwd: foreground.cwd ?? '',
          isIdle,
          agent: agent?.kind ?? null,
          agentStatus: agent?.status ?? '',
          cmdline: isIdle ? '' : line || foreground.name || 'running',
        };
      })
    )
  );
}

////////////////////////////////////////////////////////////////////////////////
// THE END
////////////////////////////////////////////////////////////////////////////////
