/**
 * @fileoverview The multiplexer behind a project's workspace: herdr or Rex
 *
 * `run` builds one workspace per project out of the tabs and panes its
 * meta.json files describe. Two programs can hold that workspace, and the two
 * live side by side:
 *
 * | run       | herdr     | Rex     |
 * | --------- | --------- | ------- |
 * | workspace | workspace | session |
 * | tab       | tab       | window  |
 * | pane      | pane      | block   |
 *
 * This module is the only place that talks to either. It picks the one in
 * use (`currentMux`), reads a meta.json's workspaces for it (`workspacesOf`),
 * and gives the rest of `run` one set of operations (`backend`) and one shape
 * of state (`readMuxState`, `readMuxPanes`).
 *
 * @module
 */

////////////////////////////////////////////////////////////////////////////////
// WHICH ONE
////////////////////////////////////////////////////////////////////////////////

/**
 * A multiplexer `run` can build workspaces in
 */
export type Mux = 'herdr' | 'rex';

/** Every multiplexer `run` knows */
export const MUXES: Mux[] = ['herdr', 'rex'];

let forced: Mux | null = null;

/**
 * Use one multiplexer whatever the terminal is: `run herdr …` and `run rex …`
 * name theirs; null goes back to detection
 */
export function setMux(mux: Mux | null): void {
  forced = mux;
}

/**
 * The multiplexer in use: the one a command named, else `RUN_MUX`, else the
 * one this terminal runs in. herdr inside a Rex terminal is herdr: the inner
 * one is the one on screen. Outside both, herdr.
 */
export function currentMux(): Mux {
  if (forced) return forced;
  const asked = Deno.env.get('RUN_MUX');
  if (asked === 'herdr' || asked === 'rex') return asked;
  if (Deno.env.get('HERDR_ENV') === '1') return 'herdr';
  if (Deno.env.get('REX_BLOCK') || Deno.env.get('TERM_PROGRAM') === 'rex') {
    return 'rex';
  }
  // Outside both (SSH, a script), herdr: it is the one in daily use; Rex is
  // reached from inside it, with `RUN_MUX=rex` or with `run rex …`
  return 'herdr';
}

/**
 * The workspaces a meta.json defines for a multiplexer. `herdr` and `rex`
 * hold the same shape; a meta.json with only one of them is used for both,
 * so a project is written once and opens in either.
 */
export function workspacesOf(meta: any, mux: Mux = currentMux()): any[] {
  const other: Mux = mux === 'herdr' ? 'rex' : 'herdr';
  const own = meta?.[mux]?.workspaces;
  if (Array.isArray(own)) return own;
  const shared = meta?.[other]?.workspaces;
  return Array.isArray(shared) ? shared : [];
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

/** A herdr command on this machine's server, or on a saved machine's */
function herdrExec(args: string[], machine: string | null = null) {
  return exec('herdr', machine ? ['--machine', machine, ...args] : args);
}

/** A herdr command's `result`; throws when herdr refuses or is not running */
async function herdrJson(args: string[]): Promise<any> {
  const { isOk, stdout, output } = await herdrExec(args);
  if (!isOk) throw new Error(output || `herdr ${args.join(' ')} failed`);
  const text = stdout.trim();
  return text ? JSON.parse(text).result : null;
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
 * An open workspace, as either multiplexer lists it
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
  name: Mux;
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

const herdrBackend: Backend = {
  name: 'herdr',

  async ensureServer() {
    try {
      await herdrJson(['workspace', 'list']);
      return;
    } catch {
      // Not running: start it headless
    }

    // Detached with nohup so the server outlives this command
    const starter = new Deno.Command('sh', {
      args: ['-c', 'nohup herdr server >/dev/null 2>&1 &'],
      stdin: 'null',
      stdout: 'null',
      stderr: 'null',
    }).spawn();
    await starter.status;

    for (let attempt = 0; attempt < 50; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      try {
        await herdrJson(['workspace', 'list']);
        return;
      } catch {
        // Not ready yet
      }
    }
    throw new Error('herdr server did not become ready in time');
  },

  async list() {
    const list = await herdrJson(['workspace', 'list']);
    return (list?.workspaces ?? []).map((workspace: any) => ({
      id: workspace.workspace_id,
      label: workspace.label,
      tabCount: workspace.tab_count,
      paneCount: workspace.pane_count,
    }));
  },

  async focusedId() {
    try {
      const list = await herdrJson(['workspace', 'list']);
      return (
        (list?.workspaces ?? []).find((workspace: any) => workspace.focused)
          ?.workspace_id ?? null
      );
    } catch {
      return null;
    }
  },

  async createWorkspace(label, cwd, env) {
    const created = await herdrJson([
      'workspace',
      'create',
      '--cwd',
      cwd,
      '--label',
      label,
      '--no-focus',
      ...envArgs(env),
    ]);
    return { id: created.workspace.workspace_id, autoTab: created.tab.tab_id };
  },

  async tabLabels(workspace) {
    const list = await herdrJson(['tab', 'list', '--workspace', workspace]);
    return (list?.tabs ?? []).map((tab: any) => tab.label);
  },

  async createTab(workspace, label, cwd, env) {
    const created = await herdrJson([
      'tab',
      'create',
      '--workspace',
      workspace,
      '--cwd',
      cwd,
      '--label',
      label,
      '--no-focus',
      ...envArgs(env),
    ]);
    return { tab: created.tab.tab_id, pane: created.root_pane.pane_id };
  },

  async split(pane, direction, cwd, kept, env) {
    const result = await herdrJson([
      'pane',
      'split',
      pane,
      '--direction',
      direction,
      '--cwd',
      cwd,
      '--no-focus',
      ...(kept !== undefined ? ['--ratio', kept.toFixed(2)] : []),
      ...envArgs(env),
    ]);
    return result.pane.pane_id;
  },

  async renamePane(pane, name) {
    await herdrJson(['pane', 'rename', pane, name]);
  },

  async zoomPane(pane) {
    await herdrJson(['pane', 'zoom', pane, '--on']);
  },

  // herdr's `pane focus` only takes a direction: zooming a pane and back is
  // the way to focus one by its id
  async focusPane(pane) {
    await herdrJson(['pane', 'zoom', pane, '--on']);
    await herdrJson(['pane', 'zoom', pane, '--off']);
  },

  async type(pane, command, machine = null) {
    const { isOk, output } = await herdrExec(
      ['pane', 'run', pane, command],
      machine
    );
    if (!isOk) throw new Error(output);
  },

  async focusTab(_workspace, tab) {
    await herdrJson(['tab', 'focus', tab]);
  },

  async closeTab(_workspace, tab) {
    await herdrJson(['tab', 'close', tab]);
  },

  async focusWorkspace(workspace) {
    await herdrJson(['workspace', 'focus', workspace]);
  },

  async closeWorkspace(workspace, machine = null) {
    const { isOk, output } = await herdrExec(
      ['workspace', 'close', workspace],
      machine
    );
    if (!isOk) throw new Error(output);
  },

  async renameWorkspace(workspace, label) {
    await herdrJson(['workspace', 'rename', workspace, label]);
  },

  async read(pane) {
    const { isOk, stdout, output } = await herdrExec([
      'pane', 'read', pane, '--source', 'recent', '--lines', '2000', '--format', 'text',
    ]);
    if (!isOk) throw new Error(output);
    return stdout;
  },

  async interrupt(pane) {
    const { isOk, output } = await herdrExec(['pane', 'send-keys', pane, 'ctrl+c']);
    if (!isOk) throw new Error(output);
  },
};

// Rex finds a block from its full id alone: the id also names its session,
// so `-s <block>` keeps a command off the session this terminal is in
const rexBackend: Backend = {
  name: 'rex',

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
 * The operations of a multiplexer
 */
export function backend(mux: Mux = currentMux()): Backend {
  return mux === 'rex' ? rexBackend : herdrBackend;
}

////////////////////////////////////////////////////////////////////////////////
// OTHER MACHINES
////////////////////////////////////////////////////////////////////////////////

/**
 * Another machine a multiplexer has saved: `label` names it to the
 * multiplexer, `target` is what `ssh` takes to reach it
 */
export interface MuxMachine {
  label: string;
  target: string;
}

/**
 * The machines a multiplexer has saved: herdr's machines
 * (`herdr machine add`) or Rex's hosts reached over SSH (`rex hosts add`)
 */
export async function readMuxMachines(mux: Mux = currentMux()): Promise<MuxMachine[]> {
  if (mux === 'rex') {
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

  const { isOk, output } = await herdrExec(['machine', 'list', '--json']);
  if (!isOk) return [];
  return (parsed(output) ?? [])
    .filter((machine: any) => machine.enabled !== false && machine.target)
    .map((machine: any) => ({ label: machine.label, target: machine.target }));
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
async function rexWindows(
  session: string,
  host: string | null = null
): Promise<RexWindow[]> {
  const view = await rexJson(
    onHost(host, ['--autostart=false', 'window', 'ls', '-s', session, '--json'])
  );
  return (view?.windows ?? []).map((window: any) => ({
    id: window.window_id,
    label: window.label ?? '',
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
  const record = (await rexBlock(block, 'program_status', host))?.records?.[0];
  return record?.app
    ? { kind: record.app, status: record.state ?? 'unknown' }
    : null;
}

const SHELL = /^-?(zsh|bash|fish|sh|dash|ksh|nu)$/;

////////////////////////////////////////////////////////////////////////////////
// STATE
////////////////////////////////////////////////////////////////////////////////

/**
 * An open workspace with its agents, in the shape `herdr workspace list`
 * gives; a Rex session is read into the same one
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
 * The state of a multiplexer's server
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
export function ownWorkspaceId(mux: Mux = currentMux()): string | null {
  if (mux === 'herdr') return Deno.env.get('HERDR_WORKSPACE_ID') ?? null;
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
 * Read the open workspaces of a multiplexer, here or on a saved machine
 * (Rex: a host of `rex hosts`, reached with `rex -S`)
 *
 * @returns Whether its server answers, and what is open in it
 */
export async function readMuxState(
  mux: Mux = currentMux(),
  machine: string | null = null
): Promise<MuxState> {
  if (mux === 'rex') {
    try {
      const { sessions } = await rexJson(
        onHost(machine, ['--autostart=false', 'ls', '--json'])
      );
      // A session of another host is never the one this terminal is in
      const own = machine ? null : ownWorkspaceId('rex');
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

  const [list, agentList] = await Promise.all([
    herdrExec(['workspace', 'list']),
    herdrExec(['agent', 'list']),
  ]);
  if (!list.isOk) return { isRunning: false, workspaces: [] };

  try {
    // A workspace's own agent_status reads "unknown" when it holds no agent
    // at all, so which workspaces have one comes from the agents themselves
    const agents: any[] = parsed(agentList.output)?.result?.agents ?? [];
    const workspaces: any[] = JSON.parse(list.output).result?.workspaces ?? [];
    return {
      isRunning: true,
      workspaces: workspaces.map((workspace) => ({
        ...workspace,
        agents: agents
          .filter((agent) => agent.workspace_id === workspace.workspace_id)
          .map((agent) => ({
            kind: agent.agent ?? 'agent',
            status: agent.agent_status ?? 'unknown',
          })),
      })),
    };
  } catch {
    return { isRunning: false, workspaces: [] };
  }
}

/**
 * Read what every pane of an open workspace is doing
 *
 * @param workspaceId - The workspace
 * @param machine - The saved machine (herdr) or host (Rex) it is on; null for this one
 * @param mux - The multiplexer holding it
 * @returns One entry per pane, in the multiplexer's order
 */
export async function readMuxPanes(
  workspaceId: string,
  machine: string | null = null,
  mux: Mux = currentMux()
): Promise<MuxPane[]> {
  if (mux === 'rex') {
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

  const result = (output: string) => parsed(output)?.result ?? {};
  const [tabList, paneList] = await Promise.all([
    herdrExec(['tab', 'list', '--workspace', workspaceId], machine),
    herdrExec(['pane', 'list', '--workspace', workspaceId], machine),
  ]);
  const tabs: any[] = result(tabList.output).tabs ?? [];
  const panes: any[] = result(paneList.output).panes ?? [];

  return await Promise.all(
    panes.map(async (pane) => {
      const tab = tabs.find((entry) => entry.tab_id === pane.tab_id);
      const info =
        result(
          (
            await herdrExec(
              ['pane', 'process-info', '--pane', pane.pane_id],
              machine
            )
          ).output
        ).process_info ?? {};
      const isIdle =
        info.foreground_process_group_id === undefined ||
        info.foreground_process_group_id === info.shell_pid;
      const leader = (info.foreground_processes ?? []).find(
        (process: any) => process.pid === info.foreground_process_group_id
      );
      return {
        paneId: pane.pane_id,
        tab: tab?.label ?? pane.tab_id,
        name: pane.label ?? '-',
        cwd: pane.cwd ?? '',
        isIdle,
        agent: pane.agent ?? null,
        agentStatus: pane.agent_status ?? '',
        cmdline: isIdle ? '' : (leader?.cmdline ?? 'running'),
      };
    })
  );
}

////////////////////////////////////////////////////////////////////////////////
// THE END
////////////////////////////////////////////////////////////////////////////////
