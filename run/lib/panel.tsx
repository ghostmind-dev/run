/** @jsxImportSource npm:react@18.3.1 */
/**
 * @fileoverview The processes panel: one project's processes and their logs
 *
 * `run project` opens it for the project of the current folder, and the
 * `run projects` dashboard opens it for the project under the cursor. On the
 * left, the project's processes and what each is doing; on the right, the
 * output of the selected one, followed as it grows. Processes are started,
 * stopped and restarted from here; they live in the runner (runner.ts), so
 * closing the panel stops nothing.
 *
 * @module
 */

// @ts-types="npm:@types/react@18.3.12"
import React, { useEffect, useRef, useState } from 'npm:react@18.3.1';
import { Box, render, Text, useApp, useInput, useStdout } from 'npm:ink@5.2.1';
import process from 'node:process';
import stringWidth from 'npm:string-width@7.2.0';
import { ago, readProcesses, selectProcesses, type ProcessReport } from './process.ts';
import {
  DEFAULT_THEME,
  fit,
  KEY_COLUMN,
  paintBackground,
  readSettings,
  saveSettings,
  THEMES,
  type Project,
  type Theme,
} from './projects.tsx';
import { allLogOf, startProcesses, stopProcesses, tailLog, whatRuns } from './runner.ts';

////////////////////////////////////////////////////////////////////////////////
// A LINE OF LOG
////////////////////////////////////////////////////////////////////////////////

// Mouse reporting, for the wheel. Off, the terminal selects text with the
// mouse; `?1007l` keeps the wheel from being sent as arrow keys instead
const MOUSE_ON = '\x1b[?1000h\x1b[?1006h';
const MOUSE_OFF = '\x1b[?1006l\x1b[?1000l\x1b[?1007l';

/** A run of a log line drawn one way */
interface Piece {
  text: string;
  color?: string;
  isBold?: boolean;
  isDim?: boolean;
}

/** One colour per process in the shared log, in the order of the list */
const NAME_COLORS = ['cyan', 'green', 'yellow', 'magenta', 'blue', 'cyanBright', 'greenBright', 'yellowBright', 'magentaBright', 'blueBright'];

const BASIC = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * Cut a text to a number of screen columns, and fill what is left
 *
 * An emoji or a CJK character takes two columns: counted as one, the line
 * runs past the edge and pushes the next one down.
 */
function cutWide(text: string, width: number): { text: string; used: number } {
  let used = 0;
  let kept = '';
  for (const { segment } of graphemes.segment(text)) {
    const size = stringWidth(segment);
    if (used + size > width) break;
    kept += segment;
    used += size;
  }
  return { text: kept, used };
}

function fitWide(text: string, width: number): string {
  const { text: kept, used } = cutWide(text, width);
  return kept + ' '.repeat(Math.max(width - used, 0));
}

/**
 * Split a log line into the runs its colour codes make, cut to a width
 *
 * A line that carries no colour of its own gets a little: its `[app]` prefix,
 * and the whole line when it speaks of an error or a warning.
 *
 * @param line - The line, with the colour codes the process wrote
 * @param width - The columns it may take; the last run is filled up to it
 * @param theme - The colours of the panel
 */
function pieces(line: string, width: number, theme: Theme): Piece[] {
  // Tabs and stray control characters would move the cursor
  // deno-lint-ignore no-control-regex
  const clean = line.replaceAll('\t', '    ').replace(/[\x00-\x08\x0b-\x1a\x1c-\x1f\x7f]/g, '');
  const found: Piece[] = [];
  let now: Piece = { text: '' };
  let last = 0;
  const push = (text: string) => {
    if (text) found.push({ ...now, text });
  };
  // deno-lint-ignore no-control-regex
  for (const match of clean.matchAll(/\x1b\[([0-9;]*)m/g)) {
    push(clean.slice(last, match.index));
    last = match.index + match[0].length;
    const codes = (match[1] || '0').split(';').map(Number);
    for (let at = 0; at < codes.length; at++) {
      const code = codes[at];
      if (code === 0) now = { text: '' };
      else if (code === 1) now = { ...now, isBold: true };
      else if (code === 2) now = { ...now, isDim: true };
      else if (code === 22) now = { ...now, isBold: false, isDim: false };
      else if (code === 39) now = { ...now, color: undefined };
      else if (code >= 30 && code <= 37) now = { ...now, color: BASIC[code - 30] };
      else if (code >= 90 && code <= 97) now = { ...now, color: `${BASIC[code - 90]}Bright` };
      else if (code === 38 || code === 48) {
        // 38;5;n and 38;2;r;g;b; a background (48) is read past and dropped
        const isIndexed = codes[at + 1] === 5;
        const value = isIndexed
          ? `ansi256(${codes[at + 2]})`
          : `rgb(${codes[at + 2]}, ${codes[at + 3]}, ${codes[at + 4]})`;
        if (code === 38) now = { ...now, color: value };
        at += isIndexed ? 2 : 4;
      }
    }
  }
  push(clean.slice(last).replaceAll('\x1b', ''));

  // No colour of its own: a little of ours
  if (found.length === 1 && !found[0].color && !found[0].isBold && !found[0].isDim) {
    const text = found[0].text;
    const prefix = text.match(/^\[[\w.-]+\]/)?.[0] ?? '';
    const rest = text.slice(prefix.length);
    const color = text.startsWith('── run ·')
      ? theme.dim
      : /\b(error|failed|fatal|panic|exception)\b/i.test(rest)
        ? theme.danger
        : /\bwarn(ing)?\b/i.test(rest)
          ? theme.marked
          : undefined;
    found.splice(0, 1, ...(prefix ? [{ text: prefix, color: theme.accent }] : []), {
      text: rest,
      color,
    });
  }

  // Cut to the width, and fill the last run
  const fitted: Piece[] = [];
  let left = width;
  for (const piece of found) {
    if (left <= 0) break;
    const { text, used } = cutWide(piece.text, left);
    if (text) fitted.push({ ...piece, text });
    left -= used;
    // A piece that was cut ends the line, even with a column left over
    if (text.length < piece.text.length) break;
  }
  if (left > 0) fitted.push({ text: ' '.repeat(left) });
  return fitted.length > 0 ? fitted : [{ text: ' '.repeat(Math.max(width, 0)) }];
}

////////////////////////////////////////////////////////////////////////////////
// PANEL
////////////////////////////////////////////////////////////////////////////////

/** After this long without a line, a running process reads as quiet */
const QUIET_MS = 5 * 60 * 1000;
/** The pulse: how much each process wrote in each of the last slices of time */
const PULSE_SLICES = 10;
const PULSE_SLICE_MS = 3000;
const PULSE_MARKS = ' ▁▂▃▄▅▆▇█';

/**
 * Draw what a process wrote lately as one mark per slice of time
 *
 * @param bytes - The bytes written in each slice, oldest first
 * @returns The marks, a low one for a few bytes and a full one for a screenful
 */
export function pulseOf(bytes: number[]): string {
  return bytes
    .map((count) =>
      count <= 0 ? '·' : PULSE_MARKS[Math.min(Math.ceil(Math.log2(count + 1) / 1.5), 8)]
    )
    .join('');
}

/** How a process reads in the list: its mark, its word, its colour */
function shown(entry: ProcessReport, theme: Theme): { mark: string; word: string; color?: string } {
  if (entry.state === 'running') {
    // Running either way: an error it wrote lately marks it, it does not make it down
    // Up is not the same as alive: a process silent for a while says so,
    // because a watcher that lost its cluster keeps running and says nothing
    const quiet = entry.lastOutput ? Date.now() - new Date(entry.lastOutput).getTime() : 0;
    const word = quiet > QUIET_MS ? `quiet ${ago(entry.lastOutput).split(' ')[0]}` : ago(entry.since);
    // Its checks say more than its output does
    if (entry.healthState === 'unhealthy') return { mark: '▲', word: 'unhealthy', color: theme.danger };
    if (entry.healthState === 'starting') return { mark: '◐', word: 'starting', color: theme.marked };
    if (entry.healthState === 'healthy') {
      return { mark: '◆', word: entry.trouble ? `${ago(entry.since)} !` : ago(entry.since), color: theme.open };
    }
    return entry.trouble
      ? { mark: '●', word: `${word} !`, color: theme.marked }
      : { mark: '●', word, color: quiet > QUIET_MS ? theme.label : theme.open };
  }
  if (entry.state === 'exited') {
    return { mark: '✗', word: `exit ${entry.exitCode ?? '?'}`, color: theme.danger };
  }
  if (entry.state === 'stopped') return { mark: '○', word: 'stopped', color: theme.label };
  if (entry.state === 'waiting') return { mark: '◌', word: 'waiting', color: theme.marked };
  return { mark: '–', word: 'down', color: theme.dim };
}

// A log to open in the pager: the panel leaves, the pager shows, the panel comes back
let pagerRequest: { path: string; selected: number } | null = null;

/**
 * How the panel was left: `back` to the projects, `reload` to start again
 * from the code on disk, `quit`
 */
export type PanelOutcome = 'back' | 'reload' | 'quit';
let outcome: PanelOutcome = 'quit';
// The theme in force, for the screen to be repainted with after the pager
let currentTheme = DEFAULT_THEME;

/** Put a text on the clipboard: `pbcopy` on a Mac, else the terminal's own (OSC 52) */
async function copyText(text: string): Promise<void> {
  try {
    const child = new Deno.Command('pbcopy', { stdin: 'piped', stdout: 'null', stderr: 'null' }).spawn();
    const writer = child.stdin.getWriter();
    await writer.write(new TextEncoder().encode(text));
    await writer.close();
    if ((await child.status).success) return;
  } catch {
    // No pbcopy here
  }
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  process.stdout.write(`\x1b]52;c;${btoa(binary)}\x07`);
}

function Panel({
  project,
  initialTheme,
  initialSelected = 0,
}: {
  project: Project;
  initialTheme: string;
  initialSelected?: number;
}) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  // T steps to the next theme, as in the projects list, and it is remembered
  const [themeName, setThemeName] = useState(initialTheme);
  const theme = THEMES[themeName] ?? THEMES[DEFAULT_THEME];
  const [size, setSize] = useState({
    columns: stdout.columns || 100,
    rows: stdout.rows || 30,
  });
  const [processes, setProcesses] = useState<ProcessReport[]>([]);
  const [selected, setSelected] = useState(initialSelected);
  const [lines, setLines] = useState<string[]>([]);
  // Lines scrolled back from the end; 0 follows the output
  const [back, setBack] = useState(0);
  const [message, setMessage] = useState('');
  // The log stands still while it is scrolled back or paused, so that text
  // can be selected; the wheel is off unless asked for, because a terminal
  // that reports the mouse to a program no longer selects text with it
  const [isPaused, setIsPaused] = useState(false);
  const [isWheelOn, setIsWheelOn] = useState(false);
  const [isWide, setIsWide] = useState(false);
  // What each process wrote in each slice of time since the panel opened,
  // measured on its log file: the list shows it as a pulse
  const [pulse, setPulse] = useState<Record<string, number[]>>({});
  const sizes = useRef<Record<string, number>>({});
  const sliceAt = useRef(Date.now());
  // Only the lines that hold this text are shown; null while none is asked
  const [filter, setFilter] = useState<string | null>(null);
  const [isTyping, setIsTyping] = useState(false);
  const isHeld = useRef(false);
  const isBusy = useRef(false);
  const selectedRef = useRef(initialSelected);
  const backRef = useRef(0);
  selectedRef.current = selected;
  backRef.current = back;
  isHeld.current = isPaused || back > 0;

  // The header, the frame and the two lines under it take twelve rows; one
  // is left free, because a frame as tall as the screen makes it scroll
  const height = Math.max(size.rows - 13, 3);

  const refresh = async () => {
    const now = await readProcesses(project);
    setProcesses(now);
    // The pulse: how much each log grew since the last look
    const grown: Record<string, number> = {};
    await Promise.all(
      now.map(async (entry) => {
        const size = await Deno.stat(entry.log).then((info) => info.size, () => 0);
        const before = sizes.current[entry.name];
        // A log that shrank was rotated: what it holds now is all new
        grown[entry.name] = before === undefined ? 0 : size >= before ? size - before : size;
        sizes.current[entry.name] = size;
      })
    );
    const isNewSlice = Date.now() - sliceAt.current >= PULSE_SLICE_MS;
    if (isNewSlice) sliceAt.current = Date.now();
    setPulse((old) => {
      const next: Record<string, number[]> = {};
      for (const entry of now) {
        const had = old[entry.name] ?? new Array(PULSE_SLICES).fill(0);
        const kept = isNewSlice ? [...had.slice(1), 0] : [...had];
        kept[kept.length - 1] += grown[entry.name] ?? 0;
        next[entry.name] = kept;
      }
      return next;
    });
    // The first row is all of them together; the processes come after it
    const at = Math.min(selectedRef.current, now.length);
    if (isHeld.current) return;
    setLines(
      await tailLog(at === 0 ? allLogOf(project.name) : now[at - 1].log, 2000, true)
    );
  };

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 1000);
    const onResize = () =>
      setSize({ columns: stdout.columns || 100, rows: stdout.rows || 30 });
    stdout.on('resize', onResize);
    return () => {
      clearInterval(timer);
      stdout.off('resize', onResize);
    };
  }, []);

  // Row 0 is all the processes together; a process is at its index plus one
  const cursor = Math.min(selected, processes.length);
  const isAll = cursor === 0;
  const current: ProcessReport | undefined = isAll ? undefined : processes[cursor - 1];

  const act = async (text: string, action: () => Promise<unknown>) => {
    if (isBusy.current) return;
    isBusy.current = true;
    setMessage(`${text}...`);
    try {
      await action();
      setMessage(text.replace(/ing\b/, 'ed'));
    } catch (error: any) {
      setMessage(`failed: ${error?.message ?? error}`);
    }
    await refresh();
    isBusy.current = false;
  };

  // The lines on show: all of them, or those that hold the filter's text
  const wanted = (filter ?? '').toLowerCase();
  const kept = wanted
    ? lines.filter((line) =>
        // deno-lint-ignore no-control-regex
        line.replace(/\x1b\[[0-9;]*m/g, '').toLowerCase().includes(wanted)
      )
    : lines;
  // The last address the selection printed: a dev server says where it listens
  let address: string | null = null;
  for (let at = lines.length - 1; at >= 0 && at >= lines.length - 500 && !address; at--) {
    // deno-lint-ignore no-control-regex
    const found = lines[at].replace(/\x1b\[[0-9;]*m/g, '').match(/https?:\/\/[^\s"'<>)\]]+/g);
    if (found) address = found[found.length - 1].replace(/[.,;:]+$/, '');
  }

  const move = (to: number) => {
    setSelected(Math.min(Math.max(to, 0), processes.length));
    setBack(0);
  };
  const scroll = (by: number) =>
    setBack(Math.min(Math.max(backRef.current + by, 0), Math.max(kept.length - height, 0)));

  useInput((input, key) => {
    // The wheel, when the terminal reports the mouse: it scrolls the log
    const mouse = input.match(/\[<(\d+);\d+;\d+[Mm]/);
    if (mouse) {
      if (mouse[1] === '64') scroll(3);
      if (mouse[1] === '65') scroll(-3);
      return;
    }
    if (isTyping) {
      // Every key is text for the filter until enter or esc
      if (key.return) {
        setIsTyping(false);
        if (!filter) setFilter(null);
      } else if (key.escape) {
        setIsTyping(false);
        setFilter(null);
      } else if (key.backspace || key.delete) {
        setFilter((filter ?? '').slice(0, -1));
      } else if (input && !key.ctrl && !key.meta) {
        setFilter((filter ?? '') + input);
      }
      setBack(0);
      return;
    }
    if (input === '/') {
      setIsTyping(true);
      setFilter(filter ?? '');
    } else if (key.escape && filter !== null) {
      // The first esc drops the filter; the next one leaves
      setFilter(null);
      setBack(0);
    } else if (input === 'b') {
      // The last address the selection printed, opened in the browser
      if (!address) {
        setMessage(`${isAll ? 'no process' : current?.name} printed no address`);
      } else {
        new Deno.Command('open', { args: [address], stdout: 'null', stderr: 'null' })
          .output()
          .then(
            () => setMessage(`opened ${address}`),
            () => setMessage(`could not open ${address}`)
          );
      }
    } else if (input === 'q' || (key.ctrl && input === 'c')) {
      outcome = 'quit';
      exit();
    } else if (key.escape || key.backspace || key.leftArrow || input === 'h') {
      outcome = 'back';
      exit();
    } else if (key.upArrow || input === 'k') {
      move(cursor - 1);
    } else if (key.downArrow || input === 'j') {
      move(cursor + 1);
    } else if (key.pageUp || input === 'u') {
      scroll(height - 1);
    } else if (key.pageDown || input === 'd') {
      scroll(-(height - 1));
    } else if (input === 'f') {
      setBack(0);
      setIsPaused(false);
    } else if (input === 'T') {
      const all = Object.keys(THEMES);
      const next = all[(all.indexOf(themeName) + 1) % all.length];
      paintBackground(THEMES[next]);
      setThemeName(next);
      saveSettings({ theme: next });
      currentTheme = next;
      setMessage(`theme: ${next}`);
    } else if (input === 'R') {
      outcome = 'reload';
      exit();

    } else if (input === 'c') {
      // What is on screen, as plain text: for a browser, an issue, an agent
      // deno-lint-ignore no-control-regex
      const plain = visible.map((line) => line.replace(/\x1b\[[0-9;]*m/g, '').replace('\t', ' │ '));
      copyText(plain.join('\n') + '\n').then(() =>
        setMessage(`copied the ${plain.length} lines on screen`)
      );
    } else if (key.return || input === 'o') {
      // The whole log in the pager: search it, select in it, q comes back here
      pagerRequest = {
        path: isAll ? allLogOf(project.name) : current!.log,
        selected: cursor,
      };
      exit();
    } else if (input === ' ') {
      setIsPaused(!isPaused);
    } else if (input === 'w') {
      setIsWide(!isWide);
    } else if (input === 'm') {
      // The wheel scrolls the log, or the mouse selects text: one at a time
      stdout.write(isWheelOn ? MOUSE_OFF : MOUSE_ON);
      setIsWheelOn(!isWheelOn);
      setMessage(isWheelOn ? 'mouse selects text' : 'wheel scrolls the log (m to select text again)');
    } else if (input === 's' && current) {
      act(`starting ${current.name}`, () => startProcesses(project.name, [current]));
    } else if (input === 'x' && current) {
      act(`stopping ${current.name}`, () => stopProcesses(project.name, [current.name]));
    } else if (input === 'r' && current) {
      act(`restarting ${current.name}`, async () => {
        await stopProcesses(project.name, [current.name]);
        await startProcesses(project.name, [current]);
      });
    } else if ('sxr'.includes(input) && input && isAll) {
      setMessage('select a process, or use a (start all) and X (stop all)');
    } else if (input === 'a') {
      act('starting all', () =>
        startProcesses(
          project.name,
          selectProcesses(project.processes).filter(
            (entry) => processes.find((known) => known.name === entry.name)?.state !== 'running'
          )
        )
      );
    } else if (input === 'X') {
      act('stopping all', () => stopProcesses(project.name));
    }
  });

  const width = size.columns;
  const inner = Math.max(width - 2, 10);
  const nameWidth = Math.max(...processes.map((entry) => entry.name.length), 8);
  // Wide: the log alone, over the whole frame, for reading and copying
  // The pulse is drawn when the screen has room for it beside the log
  const hasPulse = inner >= nameWidth + 13 + PULSE_SLICES + 1 + 50;
  const left = isWide
    ? 0
    : Math.min(nameWidth + 15 + (hasPulse ? PULSE_SLICES + 1 : 0), Math.max(Math.floor(inner / 2), 16));
  const right = isWide ? inner : Math.max(inner - left - 1, 1);
  const running = processes.filter((entry) => entry.state === 'running').length;
  const exited = processes.filter((entry) => entry.state === 'exited').length;
  const troubled = processes.filter((entry) => entry.state === 'running' && entry.trouble).length;
  const unhealthy = processes.filter(
    (entry) => entry.state === 'running' && entry.healthState === 'unhealthy'
  ).length;
  const checked = processes.filter(
    (entry) => entry.state === 'running' && entry.healthState && entry.healthState !== 'none'
  ).length;
  const healthy = processes.filter(
    (entry) => entry.state === 'running' && entry.healthState === 'healthy'
  ).length;
  const end = kept.length - back;
  const visible = kept.slice(Math.max(end - height, 0), end);

  // The same header as the projects screen: the facts on the left, the keys
  // on the right, four lines of them
  const info: [string, string, string?][] = [
    ['Project', `${project.name}  ${project.path}`],
    [
      'Processes',
      `${processes.length} (${running} running` +
        (checked > 0 ? `, ${healthy} of ${checked} healthy` : '') +
        (exited > 0 ? `, ${exited} exited` : '') +
        (troubled > 0 ? `, ${troubled} with errors in its output` : '') +
        ')',
      exited > 0 || unhealthy > 0 ? theme.danger : troubled > 0 ? theme.marked : undefined,
    ],
    [
      'Showing',
      isAll
        ? 'all, in the order the lines came'
        : current
          ? `${current.name}: ${whatRuns(current)}` +
            (current.state === 'running' ? ` · up ${ago(current.since)}` : '') +
            (current.restarts ? ` · restarted ${current.restarts}x` : '')
          : '',
    ],
    [
      'Log',
      filter !== null
        ? `/${filter}${isTyping ? '▏' : ''}  ${kept.length} of ${lines.length} lines` +
          (isTyping ? '' : '  (esc clears)')
        : back > 0
        ? `scrolled back ${back} lines, standing still`
        : isPaused
          ? 'paused'
          : current?.lastOutput && current.state === 'running'
            ? `following, last line ${ago(current.lastOutput)} ago`
            : 'following',
      filter !== null || back > 0 || isPaused ? theme.marked : undefined,
    ],
  ];
  const keys: [string, string][] = [
    ['<enter>', 'Whole log'],
    ['<s>', 'Start'],
    ['<x>', 'Stop'],
    ['<r>', 'Restart'],
    ['<a>', 'Start all'],
    ['<X>', 'Stop all'],
    ['<space>', 'Pause'],
    ['<c>', 'Copy'],
    ['</>', 'Filter'],
    ['<b>', 'Browser'],
    ['<u d>', 'Scroll'],
    ['<f>', 'Follow'],
    ['<w>', 'Wide'],
    ['<m>', 'Wheel'],
    ['<T>', 'Theme'],
    ['<esc>', 'Projects'],
    ['<R>', 'Reload'],
    ['<q>', 'Quit'],
  ];
  const isNarrow = width < 70;
  const infoWidth = isNarrow ? width - 1 : Math.min(54, Math.max(width - 44, 20));
  const hintWidth = KEY_COLUMN + 12;
  const hintColumns = isNarrow ? 0 : Math.max(Math.floor((width - infoWidth - 1) / hintWidth), 1);

  const title = ` ${project.name} processes[${processes.length}] `;
  const dashes = Math.max(inner - title.length, 0);
  const status =
    message ||
    (current?.healthNote && current.healthState !== 'healthy' && current.state !== 'stopped'
      ? `${current.name}: ${current.healthNote}`
      : current?.trouble
        ? `${current.name} ${current.state === 'exited' ? 'last said' : 'is running, and wrote'}: ${current.trouble}`
        : '');

  // Every line is as wide as the screen and carries the background
  const Line = ({ children, used }: { children?: React.ReactNode; used: number }) => (
    <Text backgroundColor={theme.background}>
      {children}
      {' '.repeat(Math.max(width - used, 0))}
    </Text>
  );
  const Key = ({ name, what }: { name: string; what: string }) => (
    <>
      <Text color={theme.key} bold>
        {name + ' '}
      </Text>
      <Text color={theme.dim}>{what + '   '}</Text>
    </>
  );
  const bar: [string, string][] = isAll
    ? [['<a>', 'Start all'], ['<X>', 'Stop all'], ['<enter>', 'Whole log'], ['<esc>', 'Projects']]
    : [['<s>', 'Start'], ['<x>', 'Stop'], ['<r>', 'Restart'], ['<enter>', 'Whole log'], ['<esc>', 'Projects']];
  const barName = ` ${isAll ? 'all' : (current?.name ?? '')}  `;
  const barUsed = barName.length + bar.reduce((sum, [name, what]) => sum + name.length + what.length + 4, 0);

  return (
    <Box flexDirection="column">
      <Line used={0} />
      {info.map(([name, value, color], index) => {
        const shownKeys = keys.slice(0, hintColumns * 4).filter((_key, at) => at % 4 === index);
        return (
          <Line key={name} used={infoWidth + shownKeys.length * hintWidth}>
            <Text color={theme.label}>{' ' + (name + ':').padEnd(12)}</Text>
            <Text color={color ?? theme.text} bold>
              {fitWide(value, infoWidth - 13)}
            </Text>
            {shownKeys.map(([keyName, what]) => (
              <Text key={keyName}>
                <Text color={theme.key} bold>
                  {'  ' + keyName.padEnd(KEY_COLUMN - 2)}
                </Text>
                <Text color={theme.dim}>{what.padEnd(12)}</Text>
              </Text>
            ))}
          </Line>
        );
      })}
      <Line used={0} />
      <Line used={inner + 2}>
        <Text color={theme.accent}>{'┌' + '─'.repeat(Math.floor(dashes / 2))}</Text>
        <Text color={theme.title} bold>
          {title.slice(0, inner)}
        </Text>
        <Text color={theme.accent}>{'─'.repeat(Math.ceil(dashes / 2)) + '┐'}</Text>
      </Line>
      {Array.from({ length: height }, (_unused, index) => {
        const entry = index === 0 ? undefined : processes[index - 1];
        const look = entry ? shown(entry, theme) : null;
        const isAt = index === cursor && (index === 0 || !!entry);
        // In the shared log a line is the process's name, a tab, then the line
        const line = visible[index] ?? '';
        const tab = isAll ? line.indexOf('\t') : -1;
        const from = tab === -1 ? '' : line.slice(0, tab);
        const fromAt = processes.findIndex((known) => known.name === from);
        const nameColumn = Math.min(nameWidth, Math.max(right - 12, 0));
        return (
          <Line key={index} used={inner + 2}>
            <Text color={theme.accent}>│</Text>
            {!isWide && (
              <Text
                color={isAt ? theme.selectionText : index === 0 ? theme.label : look?.color}
                backgroundColor={isAt ? theme.accent : undefined}
                bold={isAt}
              >
                {fit(
                  entry
                    ? ` ${look!.mark} ${entry.name.padEnd(nameWidth)} ` +
                      (hasPulse
                        ? (entry.state === 'running'
                            ? pulseOf(pulse[entry.name] ?? [])
                            : ''
                          ).padEnd(PULSE_SLICES) + ' '
                        : '') +
                      look!.word
                    : index === 0
                      ? ` ≡ ${'all'.padEnd(nameWidth)} ` +
                        (hasPulse ? 'pulse'.padEnd(PULSE_SLICES + 1) : '') +
                        (processes.length === 0 ? 'no process' : 'together')
                      : '',
                  left
                )}
              </Text>
            )}
            {!isWide && <Text color={theme.accent}>│</Text>}
            {isAll && nameColumn > 0 && (
              <Text color={fromAt === -1 ? theme.dim : NAME_COLORS[fromAt % NAME_COLORS.length]}>
                {fitWide(from, nameColumn) + ' '}
              </Text>
            )}
            {pieces(
              tab === -1 ? line : line.slice(tab + 1),
              isAll && nameColumn > 0 ? right - nameColumn - 1 : right,
              theme
            ).map((piece, at) => (
              <Text
                key={at}
                color={piece.color ?? theme.text}
                bold={piece.isBold}
                dimColor={piece.isDim}
              >
                {piece.text}
              </Text>
            ))}
            <Text color={theme.accent}>│</Text>
          </Line>
        );
      })}
      <Line used={inner + 2}>
        <Text color={theme.accent}>{'└' + '─'.repeat(inner) + '┘'}</Text>
      </Line>
      <Line used={0} />
      <Line used={Math.min(barUsed, width)}>
        {barUsed <= width && (
          <>
            <Text color={theme.label} bold>
              {barName}
            </Text>
            {bar.map(([name, what]) => (
              <Key key={name} name={name} what={what} />
            ))}
          </>
        )}
      </Line>
      <Line used={width}>
        <Text color={current?.state === 'exited' || current?.healthState === 'unhealthy' ? theme.danger : theme.marked}>
          {fitWide(status ? ` ${status}` : '', width)}
        </Text>
      </Line>
    </Box>
  );
}

////////////////////////////////////////////////////////////////////////////////
// OPENING IT
////////////////////////////////////////////////////////////////////////////////

/**
 * Show the panel on a screen that is already set up, until the person leaves
 *
 * @param project - The project whose processes to show
 * @param themeName - A theme of the dashboard; the saved one when not given
 * @returns How it was left: back to the projects, reload, or quit
 */
export async function renderPanel(project: Project, themeName?: string): Promise<PanelOutcome> {
  const wanted = themeName ?? readSettings().theme ?? DEFAULT_THEME;
  currentTheme = wanted in THEMES ? wanted : DEFAULT_THEME;
  paintBackground(THEMES[currentTheme]);
  // The mouse selects text here, whatever the screen before was doing with it
  Deno.stdout.writeSync(new TextEncoder().encode(MOUSE_OFF));
  let selected = 0;
  outcome = 'quit';
  while (true) {
    pagerRequest = null;
    const app = render(
      <Panel project={project} initialTheme={currentTheme} initialSelected={selected} />,
      { exitOnCtrlC: false }
    );
    await app.waitUntilExit();
    Deno.stdout.writeSync(new TextEncoder().encode(MOUSE_OFF));
    if (!pagerRequest) break;
    const { path, selected: at }: { path: string; selected: number } = pagerRequest;
    selected = at;
    try {
      // -R keeps the colours, +G starts at the end; the terminal is the pager's meanwhile
      await new Deno.Command('less', {
        args: ['-R', '+G', path],
        stdin: 'inherit',
        stdout: 'inherit',
        stderr: 'inherit',
      }).output();
    } catch {
      // No pager, or no log yet: back to the panel
    }
    // The pager left the alternate screen on its way out: back into it
    Deno.stdout.writeSync(new TextEncoder().encode('\x1b[?1049h\x1b[H\x1b[2J'));
    paintBackground(THEMES[currentTheme]);
  }
  return outcome;
}

