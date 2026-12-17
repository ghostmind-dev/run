---
name: run
description: How the Ghostmind `run` CLI works - the `run projects` dashboard, the workspaces it builds in Rex (one session per project), routines and meta.json. Use when the user mentions `run projects`, `run routine`, `run workspace`, `run rex`, `run process`, `run sync`, a project's Rex session, the projects dashboard or TUI, opening, starting or closing a project's workspace, or when writing or editing a meta.json (routines, the `rex` block with its tabs and panes, a pane's routine or profiles, a project's colour, tags, groups, type project/app), or wants to see, search or turn on and off Claude's plugins, skills, agents or MCP servers (`run kit`, alias `run plugins`). Also use when a routine fails, a project is missing from the dashboard, or a workspace shows as a stray.
---

# run

`run` is the command that operates Ghostmind projects on the Mac. It has four
commands and everything it knows comes from each folder's `meta.json`.

| Command | What it does |
|---|---|
| `run projects` | The dashboard: every project, its workspace (a Rex session), its git state. Where almost all the work happens |
| `run routine <name>` | Runs an entry of the folder's `routines` |
| `run workspace …` | Builds and closes workspaces from the command line. `run rex …` is a second name for the same commands |
| `run process start\|down\|status\|logs\|restart` | A project's processes, kept running by the runner with no pane. See *Processes: the runner* |
| `run project` | The processes panel of the current folder's project |
| `run sync [project]` | Start of work: fetches every project and fast-forwards the ones that are clean, closed and only behind. Everything else is left and reported. `--dry-run` fetches and says what it would pull. `--done` is the end of work: changes nothing, lists what is not on the remote, exits 1 when there is any. `--json` for scripts |
| `run upgrade` | Installs the latest release the way `run` was installed (JSR or npm), then updates this plugin. `--check` only compares. A `run` from a checkout says to `git pull` instead |
| `run kit` | The control panel for what Claude loads: plugins, skills, agents, MCP servers. Search, inspect, turn on or off everywhere or in one project |

`run --version` prints the version. `run -p <folder> <command>` runs a command
as if started in that folder. `run -g <command>` (`--global`) does the same with
the machine's own `~/.config/run/meta.json`, for every command (`run -g routine
morning`, `run -g workspace init home`). Without `-g` the global file is never read.

## The dashboard: `run projects`

A full-screen table of every project under the root, refreshed every 2 seconds.
Run it in a Rex pane. Under 72 columns (a phone) it shows NAME, CHANGES and STATUS only, with its own choice of columns.

**The root** is `--root <path>`, else `$RUN_PROJECT`, else the current folder.

**A project** is a folder whose `meta.json` has `"type": "project"`. Folders
with `"type": "app"` below it are its apps: they count in the APPS column and
never get a row. A folder with no `type`, or no `meta.json`, is not listed.

| Column | Meaning |
|---|---|
| MACHINE | `local`, or the label of the saved machine the project is on (see *Other machines*) |
| ORG | The GitHub organization or user the repository is pushed to (its `origin` remote). `none`: no repository, or no remote yet |
| BRANCH | Checked-out branch. `no git`: not a repository. `<name> (local)`: no remote. `<sha> detached`: no branch |
| CHANGES | A number: uncommitted files. `↑n`: commits not pushed. `↓n`: commits not pulled (as of the last fetch). `clean`: nothing pending. `-`: no repository |
| STATUS | See below |
| TABS, PANES | The open workspace's size |
| AGENTS | How many of the workspace's coding agents are working, out of how many it holds (`1 of 2`). `-`: it holds none. The pane view shows each one |
| GROUPS, TAGS | The project's `groups` and `tags`. TAGS lists the tags in `meta.json` order, as many whole ones as fit, then `+n`: click the tags or press `i` to see them all |

**Status** says what Rex holds:

- `open`: the project has a workspace. Rex does not say which session is on screen, so there is no `focused`.
- `here`: the workspace the dashboard itself runs in. It is never closed from the dashboard.
- `closed`: no workspace. `no workspace`: the project's `meta.json` defines none.
- `offline`: the project is on another machine that does not answer right now; it cannot be acted on.
- `stray`: a workspace (a Rex session) whose label matches no project.

A workspace belongs to a project by its **label**, not by any folder: changing
directory inside a pane changes nothing.

### Keys

| Key | Action |
|---|---|
| up/down, `j`/`k`, wheel | Move. Click selects a row |
| `tab`, left/right | Choose a button. `enter` presses it; `1`-`3` press directly; click works |
| `space` | Mark a row. `A` marks every row in view. Marked rows are the target |
| `a` | Only open projects |
| `v` | The saved views, each with its rules. `enter` applies one, `d` deletes it, `e` opens the settings file to add or change one. `[` and `]` step to the previous and next view; `0` goes back to all projects. A view stays applied until changed: `/`, `a` and `t` narrow inside it and `esc` does not remove it |
| `t` | Pick a tag or a group: `enter` narrows the table to it, `o` opens all its closed projects |
| `/` | Filter by name, folder, tag or group |
| `o` | Sort by the next column, then by none; `O` reverses the direction. A click on a column title does the same, in the table and in the pane view. Works on every screen, each with its own order, and is remembered |
| `esc` | Clear the filter, the scope and the marks |
| `enter` / `d` | On an open project: its processes, with their logs (the same screen as `run project`); `esc` there comes back |
| `r` | Rescan the folders (picks up `meta.json` edits) |
| `R` | Restart the dashboard (picks up a new version of `run`) |
| `T` | Next colour theme |
| `,` | This screen's settings: which of its columns show. Works on the projects, the tabs, a tab's panes and all panes, each with its own choice |
| shift+`,` | The dashboard's settings: theme and how the pane view opens. Both are saved in `~/.config/run/projects.json` |
| `?` | List every key. The header only shows the ones that fit the width |
| `q` | Quit |

### Buttons

- **Open**: builds the workspace of each closed target, in the background. It never switches to it: moving between workspaces is done in Rex's own sidebar.
- **Close**: closes the workspace, which kills everything running in its panes. Asks first.
- **Close others**: closes every open workspace except the target and `here`, strays included. Asks first.

When an open builds a workspace whose panes name routines, the dashboard lists
them, all ticked, and asks which to start: `space` ticks or unticks the one
under the cursor, `a` all of them, `enter` or `y` opens and starts the ticked
ones, `n` opens the panes empty. The choice is not remembered.

When panes name **profiles**, the question shows them on a line (`all`, each
profile, `none`): `p` or the left and right arrows step through them, ticking
exactly the routines of that profile. Ticks can still be changed by hand after.

The usual switch of context: go to the `here` row, **Close others**, then mark
the projects wanted and **Open**, or `t`, pick the group and `o`; then `enter`.

### Inside a project: its processes

`enter` or `d` on an open project shows its processes: what runs, a pulse of what each wrote lately, the logs, start and stop. It reads the runner only, so it is the same in any terminal. The list does not show a workspace's tabs and panes: the terminal shows those, and `run workspace status [label]` prints which pane runs what.

## The control panel: `run kit`

Too many plugins, skills and MCP servers load into every session. `run kit` (alias `run plugins`) lists them all,
with what each one costs a session in tokens (estimated from its listed name and description), and turns them on or
off **everywhere** or **here**, in one project. It starts on the project around the current folder; `p` picks another.

| Key | Does |
|---|---|
| `/` | Search names, descriptions and sources across every plugin |
| `tab` | One kind only: plugin, skill, mcp, agent |
| `enter` | Open a plugin: its skills, agents and MCP servers |
| `space` / `g` | On or off here / everywhere |
| `m` / `M` | A standalone skill's mode here / everywhere: on, name only, only by `/name`, off |
| `o` | Sort by cost |

Where it writes: everywhere is `~/.claude/settings.json` (`enabledPlugins`, `skillOverrides`); here is the project's
`.claude/settings.local.json` (same keys, wins over the user file, not committed) and, for an MCP server, the
project's `disabledMcpServers` in `~/.claude.json`. Setting here to what everywhere says removes the project's entry.
Open sessions see a change after `/reload-plugins`.

**A plugin's skills go on and off with their plugin.** Claude Code reads `skillOverrides` for a plugin skill from
managed settings only; a user or project entry for `toolkits:ship` does nothing (tried on 2.1.309). Standalone
skills (`~/.claude/skills`, `.claude/skills`) take their override. An MCP server is turned off per project only.

`run kit --json` prints every item and its state.

## Asking what is there, as an agent

Do not read the screen or walk the folders: ask `run` for JSON.

| Command | Answers |
|---|---|
| `run projects --json` | Every project: `name`, `machine`, `status`, `label` (its workspace label), `path`, `folder`, `org` and `repo` (where it is pushed, `null` when nowhere), `branch`, `changes`, `running` (its processes running out of how many, `3/8`; `null` when it has none), `processes` (their definitions), `tags`, `groups`, `apps`, the `routines` its panes name, the `tabs` of its workspace with the routines each could run, and its open `workspace` (id, size, agents) or `null`. Also the `root`, the machine that answered (`host`), the project whose workspace the command runs in (`here`, `null` outside one), the other `machines` with whether each answers, whether Rex's server runs (`server.isRunning`), and the saved `views` |
| `run projects --json --view <name>` | The same, for the projects of one view |
| `run projects --json --panes` | Adds `panes` to each open project: every pane's `paneId`, `tab`, `name`, `cwd`, `routine`, whether it is idle or holds an agent, and what is `running` |

Typical questions and where the answer is:

- *Which projects have work to commit or push?* `changes` is neither `clean` nor `null`.
- *What is running right now?* Two places: `--panes`, then the panes whose `isIdle` is false, and `run process status <project> --json` for what the runner holds (`run process status --all --json` for every project). The `processes` skill has both.
- *Where is project X and what can it run?* its `path`, and `tabs[].routines`.
- *Which projects are open, and which have an agent working?* `workspace` is not `null`; `workspace.agents[].status`.

`status` is one of `open`, `here`, `closed`, `no workspace`, `stray`.
The output reflects the moment it is asked; nothing is cached.

## The same thing as tools: `run mcp`

`run mcp --root <folder>` serves `run` over stdio as an MCP server (`claude mcp add run --scope user -- run mcp --root /Volumes/Projects`; another machine's: `ssh <host> run mcp --root …`). When a session has the `run` tools, use them in place of the commands: `projects_list`, `process_status`, `process_logs`, `process_start`, `process_stop`, `process_restart`, `routine_list`, `routine_run`, `sync`. Each runs the command it is named after and returns its JSON. `process_start` takes one project by name and cannot start every project. `routine_run` is for a routine that ends by itself (it is ended after 120 seconds): a routine that keeps running is a process.

## Acting from a session

A Claude session in a pane can answer "where am I" and open things without asking the person. `run` says what
exists and builds workspaces; the `rex` skill drives a pane that is already there.

**Where am I.** One call, `run projects --json`:

| Question | Where the answer is |
|---|---|
| Which machine am I on? | `host` (this machine's name). Rows with `machine: "local"` are on it; any other value is a saved machine's label, listed in `machines` |
| Which project is this session in? | `here`: the project whose workspace this terminal is in. Its row has `status: "here"` and its `path`. `null` means the terminal is in no project's workspace |
| What is open? | The rows whose `workspace` is not `null`, on every machine. `--panes` adds what each pane runs |

The hub is the `run` project: the workspace the person opens everything from. A session there acts on the other
projects; a session in another project acts on its own.

**Open a project's workspace**, on this machine, without leaving the current one:

```bash
run -p <path> workspace init <label> --all --no-focus   # path and label from run projects --json
```

It builds the tabs that are missing and starts nothing. Then, only when the person asked for processes to run:

| Wanted | Command |
|---|---|
| One way of working | `run workspace start <label> <profile>` |
| Every routine | `run workspace start <label>` |
| One pane | `run -p <path> workspace init <label> --all --no-focus --start --only <tab/pane>` on a workspace not yet open; on an open one, type `run routine <name>` into that pane with the `rex` skill, after checking in `--panes` that it is idle |
| See what would start | add `--dry-run` to `workspace start` |

**Show it to the person**: `run workspace attach <label>` moves the screen to that workspace. Do it only when they
asked to go there; building never needs it.

**Close one**: `run workspace terminate <label>`. It kills what runs in its panes: ask first, and never the `here` one.

**On another machine** (`machine` is not `local`): the same commands run there over SSH, in the project's folder,
`ssh <host> 'run -p <path> workspace init <label> --all --no-focus'`. An SSH command has a bare PATH: when `run` or `rex` is not found, prefix the PATH the
way the dashboard does (`$HOME/.deno/bin`, `/opt/homebrew/bin`, and for Rex the folder of its bundled `rex`).
Reading, typing into and closing a Rex session there go from here with `rex -S <label> …`.

**Before acting on a project that is not this session's own**, look at its row: an agent already `working` there
(`workspace.agents`) owns it. Hand the task over instead of typing into its panes.

## Other machines

The table also lists the projects of every machine Rex has saved with an SSH
address (`rex hosts add <label> ssh://<ssh-host>`), with that machine's label
in MACHINE. Opening one builds its workspace **on that machine**: its panes
and routines run there, and Rex shows it under that host.

- **How it reads them:** this machine runs `run projects --json` on the other one over SSH, about every 10 seconds, and merges the answer. So the other machine needs `run` (0.23 or later), Rex and its projects. `ssh <host> run upgrade` brings its `run` up to date.
- **How it acts:** Open runs `run workspace init` there, over SSH. Close, the pane view and starting a routine go from this machine with `rex -S <label>`. What is open there is also read from here, and a session belongs to a project by its label. **Close others** only closes workspaces on the machines its targets are on.
- **When a machine does not answer:** its rows stay, dimmed, with status `offline`, and nothing can be done to them. The header says which machines are online.
- **The same project on two machines** is two rows: each has its own branch and changes.
- **The pane view (`p`) works for another machine too:** its panes are read and its routines started the same way, and `--json --panes` includes them. It refreshes a little slower than a local one.
- Setting `RUN_NO_MACHINES=1` lists this machine only.

## Views: saved filters

A view is a named rule for which projects the table lists. The header always
names the view in force; `all`, every project, is the default and cannot be
deleted. Views are created
by editing the settings file, `~/.config/run/projects.json`; the dashboard
applies and deletes them but does not create them.

```json
{
  "views": {
    "music": { "tags": ["music"] },
    "ensemble": { "groups": ["ensemble", "agents"] },
    "learning": { "folders": ["library"] },
    "work": { "folders": ["ghostmind"], "openOnly": true },
    "todo": { "changes": "pending" },
    "uncommitted": { "changes": "uncommitted" },
    "apps": { "orgs": ["ghostmind-app"] },
    "unpublished": { "orgs": ["none"] },
    "closed": { "status": ["closed"] }
  },
  "startView": "work"
}
```

| Rule | A project passes when |
|---|---|
| `tags` | it has at least one of these tags |
| `groups` | it belongs to at least one of these groups |
| `folders` | it sits in one of these top-level folders (the FOLDER column) |
| `machines` | it is on one of these machines: `local`, or a saved machine's label (the MACHINE column) |
| `orgs` | its repository is pushed to one of these organizations or users (the ORG column); `none` takes the projects with no remote |
| `openOnly` | it has a workspace open |
| `changes` | `"pending"`: it has uncommitted files or commits to push or pull. `"uncommitted"`: it has uncommitted files; commits waiting to be pushed or pulled do not count. `"clean"`: it has none of these. A folder with no repository passes neither |
| `status` | its STATUS is one of these: `open` (which also takes `here`), `closed`, `no workspace`, `stray` |

A project is listed when it passes every rule the view gives; a rule left out
lets everything through. `startView` names the view the dashboard opens in;
`run projects --view <name>` overrides it, and works with `--list`.

**To add or change a view as an agent:**

1. Read `~/.config/run/projects.json` (create it as `{}` when missing).
2. Add or replace the entry under `views`, keeping every other key of the file as it is (`theme`, `panes`, `hidden` belong to the dashboard).
3. Use only tags, groups, folders and organizations that exist: `run projects --json` gives each project's `folder`, `org`, `groups` and `tags`.
4. Check it: `run projects --list --view <name>` prints exactly the projects the view lists, and fails with a message when the name is not found.

A dashboard that is already open picks the change up on `v` or `r`; no restart
is needed. To make a view match more projects, add the tag or group to those
projects' `meta.json` instead of widening the view.

## meta.json

```json
{
  "id": "aB3dE6gH9jK2",
  "name": "music",
  "type": "project",
  "description": "What it is",
  "tags": ["audio"],
  "groups": ["band"],
  "routines": {
    "dev": "skaffold dev",
    "migrate": "bash scripts/migrate.sh"
  },
  "rex": { "workspaces": [] }
}
```

- `id` is 12 random characters; `name` is what the dashboard shows.
- `tags` describe the project. `groups` name sets of projects worked on together, wherever their folders are.
- The workspace is described under `rex`. A `herdr` key from before 0.23.0 is no longer read: rename it to `rex`. Fetch the schema before editing it: `https://raw.githubusercontent.com/ghostmind-dev/run/refs/heads/main/meta/schema.json`.

## Routines

`run routine <name>` runs the entry from the `routines` of the `meta.json` in
the current folder. With no name it asks which one.

- **There is no shell.** The command is split on spaces. Anything with `cd`, `&&`, pipes, quotes or redirects goes in `scripts/<name>.sh`, and the routine is `bash scripts/<name>.sh`.
- `run routine a b` runs several routines at once. A routine cannot call other routines by name.
- **Global routines**: `run -g routine <name>` runs a routine of `~/.config/run/meta.json`, from any folder. It runs in `~/.config/run`, so a routine that needs another folder goes in a script. Each machine has its own file (setup, starting the day's tools).

## Rex

A workspace is a Rex session, a tab is a window and a pane is a block.

- **Commands:** `run workspace …` (alias `run ws`); `run rex …` is a second name for the same ones. Write `run workspace …` in instructions and routines.
- **meta.json:** the workspace is the `rex` block. `run` up to 0.22 also read a `herdr` block and had `run herdr …`; both are gone, and `run workspace init` on a `meta.json` that still has only `herdr` says to rename the key.
- **Other machines:** Rex's hosts with an `ssh://` address (`rex hosts add m1 ssh://m1`). The machine lists its folders itself (`run projects --json` over SSH, so it needs `run` and key-based SSH); its sessions, panes, typing and closing go from here through `rex -S <host>`, and a session is matched to a project by its label.
- **What Rex does not say:** which session is on screen. The dashboard's own session reads `here`, the others `open`. `run workspace attach <label>` switches the Rex app to that session; with no label it does nothing, because Rex is the terminal.

## Workspaces

One project is one workspace, named by `label`. Each `meta.json` (the
project's and each app's) contributes tabs to it.

```json
"rex": {
  "workspaces": [{
    "label": "music",
    "tabs": [{
      "label": "ui",
      "prefix": false,
      "layout": "compact",
      "compact": {
        "type": "main-side",
        "panes": [
          { "name": "server", "routine": "dev", "description": "dev server, long-running" },
          { "name": "shell", "description": "ad-hoc commands" }
        ]
      }
    }]
  }]
}
```

- Compact types: `single` (1 pane), `vertical` and `horizontal` (2), `main-side` (3), `two-by-two` (4).
- A pane starts in the folder of the `meta.json` that defines its tab.
- `routine` names the routine the pane usually runs. One per pane; it only runs when asked.
- `profiles` lists the profiles a pane is part of, on a pane that names a `routine`: `"profiles": ["web", "mobile"]`. A profile is a set of routines started together, for one way of working on the project. Names have no spaces. A pane can be in several, and a pane in none only starts under `all` or by hand. Each app's `meta.json` tags its own panes, so a profile spans the project's apps. There is no list of profiles to declare: a profile exists because a pane names it.
- `"prefix": false` keeps the tab label as written; otherwise it is prefixed with the app's name.
- `"focus": true` on a pane or a tab chooses what is active inside the workspace; it never moves you there. Only `"focus": true` on the workspace itself does, and only from the command line.

From the command line, in the project's folder:

| Command | Effect |
|---|---|
| `run workspace init <label> --all` | Builds the workspace from every `meta.json` of the project. Tabs that exist are skipped |
| `… --start` | Also types `run routine <name>` into each new pane that names one |
| `… --start --only <tab/pane,...>` | Starts only those panes; the tab is named as Rex shows it, with its app prefix |
| `… --start --profile <name>` | Starts only the panes whose `profiles` include that name |
| `… --reset` | Closes the workspace first |
| `… --no-focus` | Ignores a workspace's `"focus": true`: you stay where you are. The dashboard always passes it |
| `run workspace attach <label>` | Switches the Rex app to that session |
| `run workspace terminate <label>` | Closes it |
| `run workspace list` | Lists open workspaces |

To close every workspace and rebuild only some (after a restart of the Mac, or "close everything and give me X"), use the `reset` skill (`/run:reset`), not `--reset` one workspace at a time.

### Starting later, without restarting

`run workspace start` types the routines a workspace's panes name into them. A
workspace opened empty can be started afterwards, and a second profile added to a
first. Without a name it acts on the current folder's project. It is the terminal's
side only: a project's processes are started with `run process start`, and
`run project` knows nothing of panes.

| Command | Effect |
|---|---|
| `run workspace start [label] [profile]` | Opens the workspace or adds the tabs it lacks (like `init --all --no-focus`), then types each routine of the profile (every routine without one) into its pane. A pane already running something is left alone |
| `run workspace status [label]` | Each pane that names a routine: running (and what), idle, or not open, with its profiles |
| `… --dry-run` | Says what would start, types nothing |

`init --start` only starts panes of the tabs it creates; `run workspace start` is the one
that works on a workspace already open.

### Project colours

A workspace can carry `"color"` in the project's own `meta.json`, next to `label`: `red`, `orange`, `yellow`, `green`, `teal`, `blue`, `purple` or `pink`. `run` paints nothing with it: it is there for a tool that shows a colour beside the session.

## Traps

- **A project is missing from the dashboard**: its root `meta.json` lacks `"type": "project"`, or it sits more than four folders below the root.
- **A workspace shows as `stray`**: its label matches no project's first workspace label.
- **A routine prints nothing or fails on `&&`**: it needs a shell; move it to a script.
- **Routines did not start**: they start only when a workspace is built with `--start` or with `y` in the dashboard, and only in panes created by that build. An open workspace is never typed into.
- **Another machine shows as `offline`**: `ssh <target> run --version` must work without a password and print a version; the PATH of a command sent over SSH is not the PATH of a terminal there.
- **A view lists nothing**: its rules are combined with *and*; a project must pass all of them. Check the spelling against `run projects --list`, and that the tag or group is in the project's own `meta.json`, not an app's.
- **`-c/--cible` and `-e/--env`** load legacy `.env` files and are on their way out; apps with a `.env.schema` never use them.

## Syncing projects with their remotes

Machines share work through git only, so a folder is brought up to date when work starts and is clean when it stops. Both commands compare each project's folder with its remote; neither knows which machine it runs on.

- **`run sync`** fetches every project `run projects` lists (or the one named), then fast-forwards the current branch of each one that is clean and only behind. It prints one line per project that changed or needs a person, then a summary.
- **What it never touches**, and reports instead:
  - a folder with uncommitted files;
  - a branch that has diverged (commits on both sides);
  - a branch with no upstream;
  - a project whose workspace is open, because a `skaffold dev` there may be watching the files. Close the workspace or pull it yourself.
- **`run sync --dry-run`** fetches and says what it would pull.
- **`run sync --done`** changes nothing and does not fetch. It lists each project with uncommitted files, commits not pushed or a branch with no upstream, and exits 1 when there is any. `run` writes no commit: the session of each project does.
- **`--json`** prints `{ root, done, projects: [{ name, path, branch, result, detail }] }`, where `result` is `updated`, `ok`, `skipped`, `failed`, `pending` (with `--done`) or `no git`.
- The dashboard's CHANGES column shows `↓n` for commits not pulled as of the last fetch; `run sync` is what fetches.

## Processes: the runner

A project's long-running processes do not live in panes. Most are dev watchers (`skaffold dev`) and dev servers, but nothing in the runner is about dev: a process is any routine that stays up, and `dev` is just a name a project can give to a profile. `run` starts them in a **runner**: a supervisor per project that belongs to no terminal, keeps them alive when every window closes, and writes each one's output to a log file. The `processes` skill (`/run:processes`) is the short guide for an agent that only needs to look at them or act on them.

**Defining them**, in each app's `meta.json`:

```json
"processes": {
  "server": { "command": "bash scripts/dev.sh", "profiles": ["web"] }
}
```

- **Key:** names the process. It is called after the app (`ui`), or `<app>-<key>` when the app defines several (`native-server`, `native-device`). In the project's own `meta.json` it is called by its key.
- **`command`:** what it runs, in that folder. Like a routine it is split on spaces with no shell, so anything with `cd`, `&&`, pipes or quotes goes in a script.
- **`routine`:** instead of `command`, the name of a routine of the same file, for a command that should also be runnable by hand with `run routine <name>`. Do not write the same command in both places.
- **`profiles`:** the sets it starts with (`run process start --profile web`).
- **`auto: false`:** it starts only when named. Use it for a process that needs a person or a device.
- **`revive`:** whether the runner restarts it by itself when it has gone stale. Default: as `auto`. `"revive": false` on a server keeps the runner's hands off it; `"revive": true` on an `auto: false` process includes it.
- **Panes or runner, per project:** a pane that names a `routine` still starts it in that pane, as before; a process starts in the runner. A project with a few things to run can keep them in panes and write no `processes` block; one with many writes processes and keeps its tabs for work. A project can mix both. When a pane and a process name the same routine, starting the project sends it to the runner.
- **`health`:** how the runner tells that it works, beyond being there. One check or a list, every one must pass: `{ "http": "http://localhost:3000/health" }` (an answer below 500), `{ "port": 5432 }` (the port accepts a connection), `{ "command": "bash scripts/ready.sh" }` (exit 0, no shell). Looked at every 15 seconds: `starting` until a look passes (two minutes at most), `healthy`, `unhealthy` after three failed looks in a row. An unhealthy process is restarted when `revive` allows it. Without `health` the runner only knows that the process is there: write one for anything that listens on a port.
- **`restart`:** what happens when it ends by itself. `on-failure` (the default) starts it again when its exit code is not 0, `always` whatever the code, `no` never. It waits 5 s, then twice as long each time, and gives up after 5 ends in a row (the log says so). One that was asked to stop is never started again.
- **`after`:** the processes that must be up first: keys of the same file, or full names (`"after": ["db-server"]`). One with `health` must be healthy, one without must have run 3 seconds; the process reads `waiting` meanwhile, and starts anyway after 90 seconds.
- **Order:** processes in a folder called `db` start first; `after` is what makes one wait for another to be ready.

**Commands.** With no project named, they act on the project of the current folder.

| Command | What it does |
|---|---|
| `run process start [project]` | Starts its processes; one already running is left alone. `--profile <name>`, `--only <a,b>`, `--dry-run`. `--every-project` does it for every project on the machine; `--all` is refused, because it reads as "all of this project" |
| `run process status [project]` | Per process: `healthy`, `starting` or `unhealthy` when it has checks, else `running` (and since when; a recent error line of its output is shown beside it, and does not make it down), `exit <code>`, `stopped`, `down`. `--all`: one line per project (`3/8`). `--json` |
| `run process logs <project> [process]` | The end of its output: `--lines <n>`, `--follow`, `--json`. With no process: all of them together, in the order the lines came, each after its process's name |
| `run process restart <project> <process...>` | Stops then starts them, from `meta.json` as it is now |
| `run process stop [project]` | Stops them and ends the runner; `--only <a,b>` stops some and keeps it |
| `run project` | The same interface as `run projects`, opened on this folder's project: its processes on the left, the selected one's log on the right, with a first row `all` for every process's lines together. `s` start, `x` stop, `r` restart, `a` start all, `X` stop all, `u`/`d` scroll, `space` pause, `c` copy the lines on screen, `enter` the whole log in `less`, `w` the log alone, `esc` the list of projects, `R` reload, `q` quit |

- **One interface, two screens per project:** `run projects` and `run project` are the same application. In the list, `enter` or `d` on an open project shows its processes  and `esc` there goes back to the list; `run project` opens directly on the processes of the current folder's project. The processes screen knows nothing of Rex: it works in any terminal. The list no longer shows a workspace's tabs and panes: `run workspace status` prints them. PROCS shows `3/8`; the Open question lists the processes first, marked `(runner)`, and starts them in the runner instead of in panes. `run project start [profile]` does the same.
- **Where things are:** `~/.local/state/run/processes/<project>/`: `<process>.log` and `_all.log`, the shared one (one earlier file kept past 5 MB), `state.json`, `supervisor.log`.
- **Stopping** sends Ctrl-C to the process and everything it started, then kills what is left after 15 seconds. A watcher started with `--cleanup=false` leaves its pods in the cluster.
- **It outlives its terminal:** the runner has a session of its own, so closing the tab, the window or Rex itself stops nothing.
- **It revives stale watchers:** a `skaffold dev` that outlives a sleep is still there but no longer follows the cluster. After the machine slept more than two minutes, the runner waits for the network, then restarts each revived process, the database first. It does the same when a process's output says it lost the cluster (its dev loop ended, or the cluster's API stopped answering three times in five minutes). Each restart is a line in the log (`restarting: the machine slept 43 min`), at most one per process every five minutes; one that ends at once is tried again five times, later each time.
- **What it does not do:** restart a process that exited (it shows `exit <code>`: read its log, then `run process restart`), or survive a reboot (`run process start` again).
- **Another machine:** `ssh <host> run process start <project>`; its count shows in the dashboard's PROCS column.
