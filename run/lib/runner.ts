/**
 * @fileoverview The process runner: a project's long-running processes, kept alive
 * without a terminal
 *
 * A project's long-running processes (a `skaffold dev` watcher, a dev server,
 * anything that stays up) are
 * started by a supervisor, one per project, that belongs to no terminal: it
 * outlives the session that started it and needs no multiplexer. It owns the
 * processes, writes each one's output to a log file, and answers on a local
 * socket. `run process` and the processes panel are its clients.
 *
 * Everything about a project is in one folder:
 *
 * ```
 * ~/.local/state/run/processes/<project>/
 *   state.json        what the supervisor last knew
 *   control.sock      where it listens
 *   supervisor.log    its own output
 *   <process>.log     the output of each process
 * ```
 *
 * @module
 */

import { join } from 'node:path';

////////////////////////////////////////////////////////////////////////////////
// TYPES
////////////////////////////////////////////////////////////////////////////////

/**
 * A process of a project, as its meta.json files define it
 */
export interface ProcessDef {
  /** Its name in the runner: the app's name, or `<app>-<key>` when the app has several */
  name: string;
  /** The command it runs, split on spaces like a routine (no shell); null when it names a routine */
  command: string | null;
  /** The routine of its meta.json it runs instead, with `run routine`; null when it has a command */
  routine: string | null;
  /** Folder of the meta.json that defines it: where it runs */
  path: string;
  /** The profiles it is part of: sets of processes started together */
  profiles: string[];
  /** Whether `run process start` starts it when no process is named; false waits to be named */
  isAuto: boolean;
  /**
   * Whether the runner starts it again by itself when it has gone stale: after
   * the machine slept, or when its output says it lost the cluster. Absent: as `isAuto`.
   */
  isRevived?: boolean;
  /** How to tell that it works, beyond being there: every check must pass */
  health?: HealthCheck[];
  /**
   * What the runner does when it ends by itself: `on-failure` (absent) starts
   * it again when its exit code is not 0, `always` whatever the code, `no` never
   */
  restart?: RestartPolicy;
  /** Names of the processes that must be up, and healthy, before it starts */
  after?: string[];
}

/**
 * One way to tell that a process works: a URL that answers below 500, a
 * local port that accepts a connection, or a command that exits 0
 */
export interface HealthCheck {
  http?: string;
  port?: number;
  command?: string;
}

/** What the runner does with a process that ended by itself */
export type RestartPolicy = 'no' | 'on-failure' | 'always';

/**
 * What the checks of a running process say
 *
 * - `none`: it defines no check
 * - `starting`: no check has passed yet, and it started less than two minutes ago
 * - `healthy`: every check passed at the last look
 * - `unhealthy`: a check failed three looks in a row
 */
export type Health = 'none' | 'starting' | 'healthy' | 'unhealthy';

/**
 * What a process is doing
 *
 * - `running`: started and still there
 * - `exited`: it ended by itself, with `exitCode`
 * - `stopped`: it was asked to stop
 * - `waiting`: asked to start, held until the processes it comes `after` are up
 * - `down`: not started since the supervisor began, or no supervisor
 */
export type ProcessState = 'running' | 'exited' | 'stopped' | 'waiting' | 'down';

/**
 * A process as the runner reports it
 */
export interface ProcessStatus extends ProcessDef {
  state: ProcessState;
  pid: number | null;
  /** When it reached this state, as an ISO date; null when it never started */
  since: string | null;
  exitCode: number | null;
  /** The file its output goes to */
  log: string;
  /** What its checks say; absent from a runner older than the checks */
  healthState?: Health;
  /** The check that failed last, in a few words; null when none did */
  healthNote?: string | null;
  /** How many times in a row the runner started it again after it ended by itself */
  restarts?: number;
}

interface Request {
  command: 'status' | 'start' | 'stop' | 'restart' | 'down';
  /** `start`: the processes to start, with their definition */
  defs?: ProcessDef[];
  /** `stop` and `restart`: their names; none means all */
  names?: string[];
}

interface Response {
  isOk: boolean;
  error?: string;
  processes: ProcessStatus[];
}

/**
 * What a process runs, as a person reads it: its command, or its routine's name
 */
export function whatRuns(def: { command: string | null; routine: string | null }): string {
  return def.command ?? def.routine ?? '';
}

////////////////////////////////////////////////////////////////////////////////
// WHERE THINGS ARE
////////////////////////////////////////////////////////////////////////////////

/**
 * The folder that holds a project's runner state and logs
 */
export function runnerDir(project: string): string {
  const home = Deno.env.get('HOME') ?? '.';
  const base = Deno.env.get('XDG_STATE_HOME') ?? join(home, '.local', 'state');
  return join(base, 'run', 'processes', project);
}

const socketOf = (project: string) => join(runnerDir(project), 'control.sock');
const stateOf = (project: string) => join(runnerDir(project), 'state.json');

/**
 * The file a process writes its output to
 */
export function logOf(project: string, name: string): string {
  return join(runnerDir(project), `${name.replace(/[^\w.-]/g, '_')}.log`);
}

/**
 * The file every process of a project writes to, in the order the lines came:
 * each line is the process's name, a tab, then the line
 */
export function allLogOf(project: string): string {
  return join(runnerDir(project), '_all.log');
}

////////////////////////////////////////////////////////////////////////////////
// LOGS
////////////////////////////////////////////////////////////////////////////////

// Colours and cursor moves a process writes for a terminal
// deno-lint-ignore no-control-regex
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*(\x07|\x1b\\)|\r/g;

/**
 * Read the end of a log file
 *
 * @param path - The log file
 * @param count - How many lines from the end
 * @param isColored - Keep the colour codes the process wrote; every other
 * terminal code is removed either way
 * @returns The lines; empty when there is no file
 */
export async function tailLog(
  path: string,
  count: number,
  isColored = false
): Promise<string[]> {
  try {
    const file = await Deno.open(path, { read: true });
    try {
      const { size } = await file.stat();
      // Enough for a few hundred long lines, without reading a large file whole
      const length = Math.min(size, Math.max(count * 400, 64 * 1024));
      await file.seek(size - length, Deno.SeekMode.Start);
      const buffer = new Uint8Array(length);
      let read = 0;
      while (read < length) {
        const got = await file.read(buffer.subarray(read));
        if (got === null) break;
        read += got;
      }
      const lines = new TextDecoder()
        .decode(buffer.subarray(0, read))
        // deno-lint-ignore no-control-regex
        .replace(ANSI, (code) => (isColored && /^\x1b\[[0-9;]*m$/.test(code) ? code : ''))
        .split('\n');
      // A cut in the middle of the file starts inside a line
      if (length < size) lines.shift();
      if (lines[lines.length - 1] === '') lines.pop();
      return lines.slice(-count);
    } finally {
      file.close();
    }
  } catch {
    return [];
  }
}

const MAX_LOG = 5 * 1024 * 1024;

////////////////////////////////////////////////////////////////////////////////
// PROCESS TREES
////////////////////////////////////////////////////////////////////////////////

/**
 * A process and everything it started, deepest first
 */
async function treeOf(pid: number): Promise<number[]> {
  const { stdout } = await new Deno.Command('ps', {
    args: ['-axo', 'pid=,ppid='],
    stdout: 'piped',
    stderr: 'null',
  }).output();
  const children = new Map<number, number[]>();
  for (const line of new TextDecoder().decode(stdout).split('\n')) {
    const [child, parent] = line.trim().split(/\s+/).map(Number);
    if (!child || !parent) continue;
    children.set(parent, [...(children.get(parent) ?? []), child]);
  }
  const found: number[] = [];
  const visit = (id: number) => {
    for (const child of children.get(id) ?? []) visit(child);
    found.push(id);
  };
  visit(pid);
  return found;
}

function signal(pid: number, name: Deno.Signal): void {
  try {
    Deno.kill(pid, name);
  } catch {
    // Already gone
  }
}

function isAlive(pid: number): boolean {
  try {
    // Deno has no signal 0: SIGCONT reaches a process that is there and
    // changes nothing for one that is running
    Deno.kill(pid, 'SIGCONT');
    return true;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Stop a process and everything it started: Ctrl-C first, so a watcher can
 * clean up, then a kill for what is still there after `grace` milliseconds
 */
export async function stopTree(pid: number, grace = 15000): Promise<void> {
  const tree = await treeOf(pid);
  for (const id of tree) signal(id, 'SIGINT');
  const until = Date.now() + grace;
  while (Date.now() < until && tree.some(isAlive)) await sleep(200);
  for (const id of tree) if (isAlive(id)) signal(id, 'SIGKILL');
}

////////////////////////////////////////////////////////////////////////////////
// THE SUPERVISOR
////////////////////////////////////////////////////////////////////////////////

/** A sleep shorter than this does a watcher no harm */
const SLEEP_MS = Number(Deno.env.get('RUN_SLEEP_MS')) || 2 * 60 * 1000;
/** How often the supervisor looks at its clock */
const BEAT_MS = 5000;
/** At least this long between two restarts the runner decides by itself, per process */
const REVIVE_GAP_MS = Number(Deno.env.get('RUN_REVIVE_GAP_MS')) || 5 * 60 * 1000;
/** A process the runner restarted that ends sooner than this is tried again, a few times */
const EARLY_MS = 60 * 1000;
const RETRIES = 5;
/** A process that ran this long before ending starts its count of restarts again */
const SETTLED_MS = 5 * 60 * 1000;
/** Every this many beats the checks are run: 15 seconds */
const PROBE_BEATS = 3;
/** A process that has never been healthy is `starting` this long, then `unhealthy` */
const STARTING_MS = 2 * 60 * 1000;
/** How long a process waits for the ones it comes after, then starts anyway */
const AFTER_MS = 90 * 1000;

/**
 * Run one check of a process
 *
 * @returns null when it passes, else what failed in a few words
 */
async function probe(check: HealthCheck, cwd: string): Promise<string | null> {
  try {
    if (check.http) {
      const response = await fetch(check.http, { signal: AbortSignal.timeout(4000), redirect: 'manual' });
      await response.body?.cancel();
      return response.status < 500 ? null : `${check.http} answered ${response.status}`;
    }
    if (check.port) {
      const connection = await Promise.race([
        Deno.connect({ hostname: '127.0.0.1', port: check.port }),
        sleep(3000).then(() => null),
      ]);
      if (!connection) return `port ${check.port} did not answer`;
      connection.close();
      return null;
    }
    if (check.command) {
      const [program, ...args] = check.command.trim().split(/\s+/);
      const { success, code } = await new Deno.Command(program, {
        args,
        cwd,
        stdin: 'null',
        stdout: 'null',
        stderr: 'null',
        signal: AbortSignal.timeout(10000),
      }).output();
      return success ? null : `${check.command} exited with ${code}`;
    }
    return null;
  } catch (error: any) {
    const what = check.http ?? (check.port ? `port ${check.port}` : check.command);
    return `${what}: ${String(error?.message ?? error).split('\n')[0].slice(0, 80)}`;
  }
}

/**
 * What a watcher writes when it has lost the cluster and will not get it back
 * by itself: skaffold's dev loop ending, or the API not answering its port forwards
 */
const GAVE_UP = /task=DevLoop|subtask=-1.*exit status/;
const NO_CLUSTER = /could not map pods to service|unable to connect to the server|connection refused.*:6443|i\/o timeout.*api\/v1/i;

/** Whether the network answers: a name resolves */
async function isOnline(): Promise<boolean> {
  try {
    return (await Deno.resolveDns('cloudflare.com', 'A')).length > 0;
  } catch {
    return false;
  }
}

interface Held extends ProcessStatus {
  /** When the runner last restarted it by itself, as a time; 0 when never */
  revivedAt: number;
  /** How many times in a row it ended early after such a restart */
  retries: number;
  /** Lines of its output that said the cluster was gone, with their time */
  lost: number[];
  /** Looks in a row at which a check failed */
  failures: number;
  /** True once every check has passed since it started */
  wasHealthy: boolean;
  child: Deno.ChildProcess | null;
  /** True while it is being stopped on request, so its end reads `stopped` */
  isStopping: boolean;
}

/**
 * Run a project's supervisor until it is told `down`
 *
 * It starts nothing by itself: a client sends `start` with the definitions.
 *
 * @param project - The project's name
 */
export async function supervise(project: string): Promise<void> {
  const dir = runnerDir(project);
  await Deno.mkdir(dir, { recursive: true });
  const held = new Map<string, Held>();
  const entry = new URL('../bin/cmd.ts', import.meta.url).href;

  const report = (): ProcessStatus[] =>
    [...held.values()].map(
      ({ child: _child, isStopping: _isStopping, revivedAt: _at, retries, lost: _lost,
        failures: _failures, wasHealthy: _wasHealthy, ...status }) => ({ ...status, restarts: retries })
    );

  // One write at a time: the ends of two processes can ask at once
  let saving: Promise<void> = Promise.resolve();
  const save = (): Promise<void> => {
    saving = saving.then(async () => {
      try {
        const text = JSON.stringify(
          { project, supervisor: Deno.pid, processes: report() },
          null,
          2
        );
        // Written beside, then moved: a reader never sees half a file
        await Deno.writeTextFile(stateOf(project) + '.tmp', text);
        await Deno.rename(stateOf(project) + '.tmp', stateOf(project));
      } catch {
        // The state file is a convenience: the supervisor goes on without it
      }
    });
    return saving;
  };

  // The log of all the processes together: whole lines, as they come
  const allLog = allLogOf(project);
  const encoder = new TextEncoder();
  let together: Deno.FsFile | null = null;
  let writing: Promise<void> = Promise.resolve();
  const toAll = (name: string, lines: string[]): Promise<void> => {
    if (lines.length === 0) return writing;
    writing = writing.then(async () => {
      try {
        together ??= await Deno.open(allLog, { append: true, create: true });
        await together.write(
          encoder.encode(lines.map((line) => `${name}\t${line}\n`).join(''))
        );
      } catch {
        // The shared log could not be written: each process still has its own
      }
    });
    return writing;
  };
  const rotateAll = async () => {
    try {
      if ((await Deno.stat(allLog)).size > MAX_LOG) {
        await writing;
        together?.close();
        together = null;
        await Deno.rename(allLog, allLog + '.1');
      }
    } catch {
      // No shared log yet
    }
  };

  const note = async (path: string, text: string, name?: string) => {
    const line = `── run · ${new Date().toISOString()} · ${text} ──`;
    await Deno.writeTextFile(path, line + '\n', { append: true });
    if (name) await toAll(name, [line]);
  };

  const start = async (def: ProcessDef, revived = 0, retries = 0) => {
    const before = held.get(def.name);
    if (before?.state === 'running') return;

    const log = logOf(project, def.name);
    try {
      // One earlier file is kept when the log has grown large
      if ((await Deno.stat(log)).size > MAX_LOG) await Deno.rename(log, log + '.1');
    } catch {
      // No log yet
    }
    await rotateAll();
    await note(log, `started ${whatRuns(def)} in ${def.path}`, def.name);

    // A command is run as it is written, split on spaces: there is no shell,
    // as for a routine. A routine goes through `run routine`.
    const [program, ...rest] = def.command
      ? def.command.trim().split(/\s+/)
      : [Deno.execPath(), 'run', '-A', entry, 'routine', def.routine ?? ''];
    const child = new Deno.Command(program, {
      args: rest,
      cwd: def.path,
      // Its output goes to a file, where most programs drop their colours
      // unless asked to keep them
      env: { FORCE_COLOR: '1', CLICOLOR_FORCE: '1' },
      stdin: 'null',
      stdout: 'piped',
      stderr: 'piped',
    }).spawn();

    const startedAt = new Date().toISOString();
    const entryHeld: Held = {
      ...def,
      state: 'running',
      pid: child.pid,
      since: startedAt,
      exitCode: null,
      log,
      child,
      isStopping: false,
      revivedAt: revived,
      retries,
      lost: [],
      failures: 0,
      wasHealthy: false,
      healthState: def.health?.length ? 'starting' : 'none',
      healthNote: null,
    };
    held.set(def.name, entryHeld);

    const file = await Deno.open(log, { append: true, create: true });
    const copy = async (stream: ReadableStream<Uint8Array>) => {
      // The shared log takes whole lines: what is left of a chunk waits
      const decoder = new TextDecoder();
      let rest = '';
      for await (const chunk of stream) {
        try {
          await file.write(chunk);
        } catch {
          // The log could not be written: the process goes on
        }
        const parts = (rest + decoder.decode(chunk, { stream: true })).split('\n');
        rest = parts.pop() ?? '';
        toAll(def.name, parts);
        for (const line of parts) heard(entryHeld, line);
      }
      if (rest) toAll(def.name, [rest]);
    };
    const copied = Promise.all([copy(child.stdout), copy(child.stderr)]);

    child.status.then(async ({ code }) => {
      await copied;
      file.close();
      // A restart may already have put another process under this name
      if (held.get(def.name) !== entryHeld) return;
      entryHeld.state = entryHeld.isStopping ? 'stopped' : 'exited';
      entryHeld.exitCode = code;
      entryHeld.pid = null;
      entryHeld.child = null;
      entryHeld.since = new Date().toISOString();
      await note(log, entryHeld.isStopping ? 'stopped' : `exited with code ${code}`, def.name);
      await save();
      if (entryHeld.isStopping || isDown) return;
      // What ended by itself is started again, later each time, a few times,
      // then left for a person. One that ran a good while starts its count again.
      const ran = Date.now() - Date.parse(startedAt);
      const policy = def.restart ?? 'on-failure';
      // Restarted by the runner and gone at once: the cluster was not back yet
      const wasEarly = !!entryHeld.revivedAt && Date.now() - entryHeld.revivedAt < EARLY_MS;
      if (!wasEarly && (policy === 'no' || (policy === 'on-failure' && code === 0))) return;
      const tries = ran > SETTLED_MS ? 0 : entryHeld.retries;
      if (tries >= RETRIES) {
        await note(log, `it ended ${RETRIES} times in a row: left as it is`, def.name);
        return;
      }
      const wait = (wasEarly ? 30_000 : 5_000) * 2 ** tries;
      await note(log, `starting it again in ${wait / 1000} s (${tries + 1} of ${RETRIES})`, def.name);
      setTimeout(() => {
        if (held.get(def.name) === entryHeld && !isDown && !entryHeld.isStopping) {
          start(def, wasEarly ? Date.now() : 0, tries + 1).then(save);
        }
      }, wait);
    });
  };

  const isRevived = (def: ProcessDef) => def.isRevived ?? def.isAuto;

  // The definition a held process was started from
  const defOf = (entryHeld: Held): ProcessDef => {
    const { child: _child, isStopping: _isStopping, revivedAt: _at, retries: _retries, lost: _lost,
      failures: _failures, wasHealthy: _wasHealthy, state: _state, pid: _pid, since: _since,
      exitCode: _code, log: _log, healthState: _health, healthNote: _note, restarts: _restarts,
      ...def } = entryHeld;
    return def;
  };

  // Run the checks of every running process, and act on one that fails
  let isProbing = false;
  const probeAll = async () => {
    if (isProbing || isWaking || isDown) return;
    isProbing = true;
    let hasChanged = false;
    try {
      await Promise.all(
        [...held.values()].map(async (entryHeld) => {
          if (entryHeld.state !== 'running' || !entryHeld.health?.length) return;
          const results = await Promise.all(
            entryHeld.health.map((check) => probe(check, entryHeld.path))
          );
          if (held.get(entryHeld.name) !== entryHeld || entryHeld.state !== 'running') return;
          const failed = results.find((result) => result !== null) ?? null;
          const before = entryHeld.healthState;
          if (!failed) {
            entryHeld.failures = 0;
            entryHeld.wasHealthy = true;
            entryHeld.healthState = 'healthy';
            entryHeld.healthNote = null;
          } else {
            entryHeld.healthNote = failed;
            const isYoung = Date.now() - Date.parse(entryHeld.since ?? '') < STARTING_MS;
            if (!entryHeld.wasHealthy && isYoung) {
              entryHeld.healthState = 'starting';
            } else if (++entryHeld.failures >= 3) {
              entryHeld.healthState = 'unhealthy';
            }
          }
          if (entryHeld.healthState === before) return;
          hasChanged = true;
          await note(
            entryHeld.log,
            entryHeld.healthState === 'unhealthy' ? `unhealthy: ${failed}` : entryHeld.healthState ?? '',
            entryHeld.name
          );
          // Up and not working is what a restart is for, when it may be restarted
          if (entryHeld.healthState === 'unhealthy' && isRevived(entryHeld)) {
            revive(entryHeld.name, `its check failed: ${failed}`);
          }
        })
      );
    } finally {
      isProbing = false;
    }
    if (hasChanged) await save();
  };

  // Start the processes asked for: those that come after others wait for them
  const startAll = async (defs: ProcessDef[]) => {
    const isReady = (name: string) => {
      const other = held.get(name);
      if (!other || other.state !== 'running') return false;
      if (other.health?.length) return other.healthState === 'healthy';
      return Date.now() - Date.parse(other.since ?? '') > 3000;
    };
    const waits = (def: ProcessDef) =>
      (def.after ?? []).filter(
        (name) => name !== def.name && (held.has(name) || defs.some((other) => other.name === name))
      );
    for (const def of defs.filter((entry) => waits(entry).length === 0)) await start(def);
    for (const def of defs.filter((entry) => waits(entry).length > 0)) {
      if (held.get(def.name)?.state === 'running') continue;
      const log = logOf(project, def.name);
      held.set(def.name, {
        ...def, state: 'waiting', pid: null, since: new Date().toISOString(), exitCode: null, log,
        child: null, isStopping: false, revivedAt: 0, retries: 0, lost: [], failures: 0,
        wasHealthy: false, healthState: 'none', healthNote: `waiting for ${waits(def).join(', ')}`,
      });
      // Not awaited: the one who asked gets an answer now, the start comes later
      (async () => {
        const until = Date.now() + AFTER_MS;
        while (Date.now() < until && !waits(def).every(isReady)) await sleep(1000);
        const mine = held.get(def.name);
        if (isDown || mine?.state !== 'waiting' || mine.isStopping) return;
        if (!waits(def).every(isReady)) {
          await note(log, `started without ${waits(def).filter((name) => !isReady(name)).join(', ')}: not ready after ${AFTER_MS / 1000} s`, def.name);
        }
        held.delete(def.name);
        await start(def);
        await save();
      })();
    }
  };

  // Stop then start a process the runner found stale, and say why in its log
  const revive = async (name: string, why: string) => {
    const entryHeld = held.get(name);
    if (!entryHeld || entryHeld.state !== 'running' || entryHeld.isStopping) return;
    if (Date.now() - entryHeld.revivedAt < REVIVE_GAP_MS) return;
    const { log } = entryHeld;
    const def = defOf(entryHeld);
    await note(log, `restarting: ${why}`, name);
    await stop(name);
    await start(def, Date.now());
    await save();
  };

  // A line of a process's output: does it say the cluster is gone?
  const heard = (entryHeld: Held, line: string) => {
    if (!isRevived(entryHeld) || entryHeld.state !== 'running') return;
    const now = Date.now();
    if (GAVE_UP.test(line)) {
      revive(entryHeld.name, 'its dev loop ended');
    } else if (NO_CLUSTER.test(line)) {
      // Once is a pod being replaced; three times in five minutes is the cluster gone
      entryHeld.lost = [...entryHeld.lost.filter((at) => now - at < 5 * 60 * 1000), now];
      if (entryHeld.lost.length >= 3) {
        entryHeld.lost = [];
        revive(entryHeld.name, 'it lost the cluster');
      }
    }
  };

  // The machine slept when the clock moved much further than a beat. A
  // watcher is still there after that, but its connection to the cluster is not.
  let lastBeat = Date.now();
  let isWaking = false;
  let beats = 0;
  const beat = setInterval(async () => {
    const now = Date.now();
    const gap = now - lastBeat;
    lastBeat = now;
    beats += 1;
    // Every beat while something is starting or waited for, so that what
    // comes after it does not wait longer than it must
    const isSettling = [...held.values()].some(
      (entryHeld) => entryHeld.state === 'waiting' || entryHeld.healthState === 'starting'
    );
    if (beats % PROBE_BEATS === 0 || isSettling) probeAll();
    if (gap < SLEEP_MS || isWaking || isDown) return;
    isWaking = true;
    try {
      // The network comes back a little after the screen does
      for (let attempt = 0; attempt < 60 && !(await isOnline()); attempt++) await sleep(2000);
      await sleep(5000);
      const minutes = Math.round(gap / 60000);
      const names = [...held.values()]
        .filter((entryHeld) => entryHeld.state === 'running' && isRevived(entryHeld))
        .sort((a, b) => Number(b.path.endsWith('/db')) - Number(a.path.endsWith('/db')))
        .map((entryHeld) => entryHeld.name);
      for (const name of names) {
        // A restart for another reason a moment ago is not a reason to skip this one
        const entryHeld = held.get(name);
        if (entryHeld) entryHeld.revivedAt = 0;
        await revive(name, `the machine slept ${minutes} min`);
      }
    } finally {
      lastBeat = Date.now();
      isWaking = false;
    }
  }, BEAT_MS);

  const stop = async (name: string) => {
    const entryHeld = held.get(name);
    if (entryHeld?.state === 'waiting') {
      // Not started yet: it no longer will be
      entryHeld.isStopping = true;
      entryHeld.state = 'stopped';
      entryHeld.healthNote = null;
      return;
    }
    if (entryHeld?.state === 'exited') {
      // It may be about to be started again: asked to stop, it is not
      entryHeld.isStopping = true;
      entryHeld.state = 'stopped';
      return;
    }
    if (!entryHeld?.child || entryHeld.pid === null) return;
    entryHeld.isStopping = true;
    const { child } = entryHeld;
    await stopTree(entryHeld.pid);
    await child.status;
  };

  const named = (names?: string[]) =>
    names?.length ? names.filter((name) => held.has(name)) : [...held.keys()];

  let isDown = false;

  const handle = async (request: Request): Promise<Response> => {
    try {
      if (request.command === 'start') {
        await startAll(request.defs ?? []);
      } else if (request.command === 'stop') {
        await Promise.all(named(request.names).map(stop));
      } else if (request.command === 'restart') {
        for (const name of named(request.names)) {
          const def = defOf(held.get(name)!);
          await stop(name);
          await start(def);
        }
      } else if (request.command === 'down') {
        await Promise.all([...held.keys()].map(stop));
        isDown = true;
      }
      // Let the ends of the processes just stopped reach the state
      await sleep(50);
      await save();
      return { isOk: true, processes: report() };
    } catch (error: any) {
      return { isOk: false, error: String(error?.message ?? error), processes: report() };
    }
  };

  try {
    await Deno.remove(socketOf(project));
  } catch {
    // No socket left behind
  }
  const listener = Deno.listen({ transport: 'unix', path: socketOf(project) });
  await save();

  // Asked to end from outside: stop everything first, like `down`
  const end = async () => {
    await handle({ command: 'down' });
    listener.close();
  };
  Deno.addSignalListener('SIGTERM', end);
  Deno.addSignalListener('SIGINT', end);
  // Its terminal closing is not a reason to stop
  Deno.addSignalListener('SIGHUP', () => {});

  try {
    for await (const connection of listener) {
      (async () => {
        try {
          const buffer = new Uint8Array(1024 * 1024);
          let text = '';
          while (!text.includes('\n')) {
            const got = await connection.read(buffer);
            if (got === null) break;
            text += new TextDecoder().decode(buffer.subarray(0, got));
          }
          const response = await handle(JSON.parse(text));
          await connection.write(new TextEncoder().encode(JSON.stringify(response) + '\n'));
        } catch {
          // A client that went away, or sent something unreadable
        } finally {
          try {
            connection.close();
          } catch {
            // Already closed
          }
          if (isDown) listener.close();
        }
      })();
    }
  } catch {
    // The listener was closed
  }

  try {
    await Deno.remove(socketOf(project));
  } catch {
    // Already gone
  }
  await save();
  Deno.exit(0);
}

////////////////////////////////////////////////////////////////////////////////
// THE CLIENT
////////////////////////////////////////////////////////////////////////////////

/**
 * Ask a project's supervisor something
 *
 * @returns Its answer; null when no supervisor is listening
 */
async function ask(project: string, request: Request): Promise<Response | null> {
  let connection: Deno.UnixConn;
  try {
    connection = await Deno.connect({ transport: 'unix', path: socketOf(project) });
  } catch {
    return null;
  }
  try {
    await connection.write(new TextEncoder().encode(JSON.stringify(request) + '\n'));
    const buffer = new Uint8Array(64 * 1024);
    let text = '';
    while (!text.includes('\n')) {
      const got = await connection.read(buffer);
      if (got === null) break;
      text += new TextDecoder().decode(buffer.subarray(0, got));
    }
    return JSON.parse(text);
  } catch {
    return null;
  } finally {
    try {
      connection.close();
    } catch {
      // Already closed
    }
  }
}

/**
 * Whether a project's supervisor is running
 */
export async function isSupervised(project: string): Promise<boolean> {
  return (await ask(project, { command: 'status' })) !== null;
}

/**
 * Start a project's supervisor when it is not running, detached from this
 * terminal, and wait until it listens
 */
async function ensureSupervisor(project: string): Promise<void> {
  if (await isSupervised(project)) return;
  const dir = runnerDir(project);
  await Deno.mkdir(dir, { recursive: true });
  const entry = new URL('../bin/cmd.ts', import.meta.url).href;

  // The supervisor gets a session of its own (`setsid`), under a shell that
  // ends at once: no terminal, no parent. Without its own session it stays in
  // the terminal's, and closing that terminal hangs up on it and on every
  // process it runs. macOS has no `setsid` command: perl makes the call.
  const starter = new Deno.Command('sh', {
    args: [
      '-c',
      'if command -v setsid >/dev/null 2>&1; ' +
        'then nohup setsid "$@" >> "$0" 2>&1 & ' +
        'else nohup perl -MPOSIX -e "setsid(); exec @ARGV" "$@" >> "$0" 2>&1 & fi',
      join(dir, 'supervisor.log'),
      Deno.execPath(),
      'run',
      '-A',
      entry,
      'process',
      'supervise',
      project,
    ],
    stdin: 'null',
    stdout: 'null',
    stderr: 'null',
  }).spawn();
  await starter.status;

  for (let attempt = 0; attempt < 100; attempt++) {
    await sleep(100);
    if (await isSupervised(project)) return;
  }
  throw new Error(
    `the supervisor of ${project} did not start: see ${join(dir, 'supervisor.log')}`
  );
}

/**
 * Read what the runner knows of a project's processes
 *
 * @param project - The project's name
 * @param defs - Its processes, as its meta.json files define them now
 * @returns One entry per defined process, then the ones the supervisor still
 *          holds that are no longer defined
 */
export async function readRunner(
  project: string,
  defs: ProcessDef[]
): Promise<ProcessStatus[]> {
  const known = (await ask(project, { command: 'status' }))?.processes ?? [];
  const blank = (def: ProcessDef): ProcessStatus => ({
    ...def,
    state: 'down',
    pid: null,
    since: null,
    exitCode: null,
    log: logOf(project, def.name),
  });
  return [
    ...defs.map((def) => {
      const found = known.find((entry) => entry.name === def.name);
      // What runs is reported as it was started; the rest follows meta.json
      return found
        ? { ...def, ...found, profiles: def.profiles, isAuto: def.isAuto, isRevived: def.isRevived }
        : blank(def);
    }),
    ...known.filter((entry) => !defs.some((def) => def.name === entry.name)),
  ];
}

/**
 * Start processes of a project in its runner, starting the runner when needed
 *
 * @returns The state of every process the runner holds afterwards
 */
export async function startProcesses(
  project: string,
  defs: ProcessDef[]
): Promise<ProcessStatus[]> {
  await ensureSupervisor(project);
  const response = await ask(project, { command: 'start', defs });
  if (!response?.isOk) throw new Error(response?.error ?? 'the supervisor did not answer');
  return response.processes;
}

/**
 * Stop processes of a project; none named stops them all and ends its runner
 *
 * @returns False when no runner was there
 */
export async function stopProcesses(project: string, names: string[] = []): Promise<boolean> {
  const response = await ask(
    project,
    names.length > 0 ? { command: 'stop', names } : { command: 'down' }
  );
  return response !== null;
}

/**
 * Stop then start processes of a project again, as they were last started
 *
 * @returns False when no runner was there
 */
export async function restartProcesses(project: string, names: string[]): Promise<boolean> {
  return (await ask(project, { command: 'restart', names })) !== null;
}
