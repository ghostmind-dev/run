---
name: processes
description: See what runs in a project, in the runner and in its Rex panes, and control a project's processes (skaffold watchers, dev servers) that `run` keeps alive in its runner, with no terminal pane - which ones run, since when, their logs, starting, stopping and restarting one. Use when the user asks "is the dev server running", "what is running in potion", "show me the logs of the api", "why did the ui stop reloading", "restart the worker", "start dev for tags", "stop everything in relay", or when a change needs checking in a running process, or a `processes` block of a meta.json is being written.
---

# Processes

A project's processes run in `run`'s runner, not in panes. Everything here is a command with JSON output: no terminal to read, nothing to type into.

## What runs in a project: two places

A project runs things in the runner (its `processes`), in panes of its Rex workspace (a pane that names a routine, or a command someone typed), or both. Ask both, from any session and any folder:

```bash
run process status <project> --json     # the runner: every process and its state
run projects --json --panes             # the panes: take the project by `name`, read `panes`
```

- **Runner:** `projects[0].processes[]`, each with `name`, `state`, `pid`, `since`, `log`, `trouble`.
- **Panes:** each entry of `panes` has `tab`, `name`, `isIdle`, `running` (the command line), `agent`. A pane with `isIdle` false is running something. `panes` is absent when the project's workspace is closed: nothing runs in panes then.
- The same project can be listed once per machine: take the one whose `machine` is `local`, or ask the other machine with `ssh <host> run process status <project> --json`.
- A process in the runner is started, stopped and restarted with the commands below. A program in a pane belongs to that pane: read it with `rex capture`, and leave stopping it to the user unless asked.

## Look first

```bash
run process status <project> --json     # every process of one project
run process status --all --json         # every project on this machine
```

Each process has `name`, `routine`, `path`, `state`, `pid`, `since`, `exitCode`, `log` (its file), `lastOutput`, `trouble`, and from its checks `healthState`, `healthNote` and `restarts`.

**Never `run process start --all`:** it is refused, because it once started every project on the machine. With no flag, `start` takes the project named or the current folder's; `--every-project` is the explicit way to start them all, and only when the person asked for exactly that.

**Whether a process is up is `state`; whether it works is `healthState`, when it defines checks.** `trouble` is a line of its output, kept as a hint. A process with no `health` in its `meta.json` has `healthState: "none"`: the runner only knows it is there.

| `state` | Meaning | What to do |
|---|---|---|
| `running`, `trouble` null | It works | Nothing |
| `running`, `trouble` set | It is up. It wrote a line that looks like an error in the last ten minutes of output; that can be a request that failed, not the process | Read the log before concluding; never report it as down |
| `running`, `healthState` `healthy` | Its checks pass: it works, measured | Nothing |
| `running`, `healthState` `starting` | No check has passed yet, in its first two minutes | Wait |
| `running`, `healthState` `unhealthy` | It is there and does not answer: a check failed three looks in a row; `healthNote` says which | Read the log. The runner restarts it by itself when `revive` allows it |
| `waiting` | It was asked to start and waits for the processes it comes `after`; `healthNote` names them | Look at those processes |
| `exited` | It ended by itself, with `exitCode`. `restarts` counts the times the runner started it again; after 5 ends in a row it is left as it is | Read the log, fix the cause, then restart |
| `stopped` | Someone stopped it | Start it only if asked |
| `down` | Not started since the runner began | Start it only if asked |

## Read a log

```bash
run process logs <project> <process> --lines 200          # text
run process logs <project> <process> --json               # { state, log, lines }
run process logs <project> --lines 200                    # all of them together
```

With no process named, the lines of every process come in the order they were written, each after its process's name: the way to see what happened across the project around one moment.

The file itself is at `log`; read it directly for more than the end. A line starting `── run ·` marks a start, a stop or an exit.

## Act

```bash
run process start <project>                       # start what is not running
run process start <project> --only api,worker     # some
run process start <project> --profile web         # one profile
run process restart <project> <process>        # after a change the watcher did not pick up
run process stop <project> --only ui           # stop one
run process stop <project>                     # stop all and end the runner
```

- **Start or stop only what the user asked for.** These are the user's running watchers: a stop interrupts their work, and a watcher restarted in a loop hides its error.
- **The runner restarts stale watchers itself** after a sleep or a lost cluster: a line `── run · … · restarting: …` in the log says so. Do not restart one for that reason again.
- **A watcher reloads by itself.** After editing source, read its log to see the reload; restart only when the log shows it did not pick the change up, or its configuration changed.
- **After a start, wait a few seconds, then read the status again**: a process that fails at once shows `exited`.
- On another machine: the same commands through `ssh <host>`.

## Define a process

In the app's `meta.json`, beside its `routines`:

```json
"processes": {
  "server": { "command": "bash scripts/dev.sh", "profiles": ["web"] }
}
```

- The key names the process: it is called after the app, or `<app>-<key>` when the app has several.
- `command` is what it runs, in that folder, split on spaces with no shell. `routine` can name a routine of the same file instead. `profiles` are the sets it starts with. `"auto": false` keeps it out of a plain `run process start` (a process that needs a device or a person).
- The `run` skill, section *Processes: the runner*, has the rest.
