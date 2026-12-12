---
name: run
description: How the Ghostmind `run` CLI works - the `run projects` dashboard, the workspaces it builds in herdr or in Rex (the user's choice of terminal multiplexer), routines and meta.json. Use when the user mentions `run projects`, `run routine`, `run workspace`, `run herdr`, `run rex`, working in Rex or in herdr, a Rex session or a herdr workspace of a project, the projects dashboard or TUI, opening, starting or closing a project's workspace, or when writing or editing a meta.json (routines, the `herdr` or `rex` block with its tabs and panes, a pane's routine or profiles, a project's colour, tags, groups, type project/app), or wants project colours in herdr's sidebar shown or hidden (`run herdr colors`), or wants to see, search or turn on and off Claude's plugins, skills, agents or MCP servers (`run kit`, alias `run plugins`). Also use when a routine fails, a project is missing from the dashboard, or a workspace shows as a stray.
---

# run

`run` is the command that operates Ghostmind projects on the Mac. It has four
commands and everything it knows comes from each folder's `meta.json`.

| Command | What it does |
|---|---|
| `run projects` | The dashboard: every project, its workspace (in herdr or in Rex), its git state. Where almost all the work happens |
| `run routine <name>` | Runs an entry of the folder's `routines` |
| `run project start [profile]` | Starts the routines of the current folder's project: one profile, or all. What already runs is left alone |
| `run project status` | What each routine pane of the current folder's project is running |
| `run workspace …` | Builds and closes workspaces from the command line, in herdr or Rex, whichever the terminal runs in. `run herdr …` and `run rex …` name one (see *herdr or Rex*) |
| `run dev up\|down\|status\|logs` | A project's dev routines in the background, in the project's workspace, with no tab to look at. See *Background dev* |
| `run sync [project]` | Start of work: fetches every project and fast-forwards the ones that are clean, closed and only behind. Everything else is left and reported. `--dry-run` fetches and says what it would pull. `--done` is the end of work: changes nothing, lists what is not on the remote, exits 1 when there is any. `--json` for scripts |
| `run upgrade` | Installs the latest release the way `run` was installed (JSR or npm), then updates this plugin. `--check` only compares. A `run` from a checkout says to `git pull` instead |
| `run kit` | The control panel for what Claude loads: plugins, skills, agents, MCP servers. Search, inspect, turn on or off everywhere or in one project |

`run --version` prints the version. `run -p <folder> <command>` runs a command
as if started in that folder. `run -g <command>` (`--global`) does the same with
the machine's own `~/.config/run/meta.json`, for every command (`run -g routine
morning`, `run -g workspace init home`). Without `-g` the global file is never read.

## The dashboard: `run projects`

A full-screen table of every project under the root, refreshed every 2 seconds.
Run it in a pane of the multiplexer in use (herdr or Rex: see *herdr or Rex*). Under 72 columns (a phone) it shows NAME, CHANGES and STATUS only, with its own choice of columns.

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
| TABS, PANES | The open workspace's size, from the multiplexer |
| AGENTS | How many of the workspace's coding agents are working, out of how many it holds (`1 of 2`). `-`: it holds none. The pane view shows each one |
| GROUPS, TAGS | The project's `groups` and `tags`. TAGS lists the tags in `meta.json` order, as many whole ones as fit, then `+n`: click the tags or press `i` to see them all |

**Status** only describes the multiplexer in use, so the same project can be `open` in herdr and `closed` in Rex:

- `open`: the project has a workspace. `focused`: it is the one on screen (herdr only: Rex does not say).
- `here`: the workspace the dashboard itself runs in. It is never closed from the dashboard.
- `closed`: no workspace. `no herdr`: the project defines none, in either block (the name is older than Rex).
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
| `p` | Show the panes of an open project (see below) |
| `r` | Rescan the folders (picks up `meta.json` edits) |
| `R` | Restart the dashboard (picks up a new version of `run`) |
| `T` | Next colour theme |
| `,` | This screen's settings: which of its columns show. Works on the projects, the tabs, a tab's panes and all panes, each with its own choice |
| shift+`,` | The dashboard's settings: theme and how the pane view opens. Both are saved in `~/.config/run/projects.json` |
| `?` | List every key. The header only shows the ones that fit the width |
| `q` | Quit |

### Buttons

- **Open**: builds the workspace of each closed target, in the background. It never switches to it: moving between workspaces is done in the multiplexer's own sidebar.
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

### The panes of an open project

`p` on an open project (or **Open** on it) opens its pane view, which has two
levels and one alternative listing:

- **Tabs**: one line per tab, with how many panes it has, how many name a routine, and how many are running something. `enter` goes into a tab.
- **A tab's panes**: each pane, the routine it names, and what is running in it now (`idle`, a command, or an agent and its state). `esc` or left goes back to the tabs.
- **All panes** (`f`): every pane of every tab in one list. `f` again returns to the tabs. The choice is remembered: the pane view opens the same way next time.

`s` starts the selected line: a pane's routine, or every pane of a tab. `S`
starts every idle pane that names a routine. On a pane, `enter` lists the
routines of the `meta.json` its tab comes from (the pane's own one marked as
default) and runs the one chosen; `s` does the same when the pane names none. Only an idle shell is typed into:
a pane already running something is skipped. `esc` at the tabs returns to the
projects.

`run projects --dry-run` shows what each action would do without doing it.
`run projects --list` prints the table once.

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
| `run projects --json` | Every project: `name`, `machine`, `status`, `label` (its workspace label), `path`, `folder`, `org` and `repo` (where it is pushed, `null` when nowhere), `branch`, `changes`, `dev` (its dev routines running out of how many, `3/8`; `null` when it has none), `tags`, `groups`, `apps`, the `routines` its panes name, the `tabs` of its workspace with the routines each could run, and its open `workspace` (id, size, agents) or `null`. Also the `root`, the machine that answered (`host`), the project whose workspace the command runs in (`here`, `null` outside one), the other `machines` with whether each answers, the multiplexer read (`mux`: `herdr` or `rex`), whether it runs (`herdr.isRunning`, whichever it is), and the saved `views` |
| `run projects --json --view <name>` | The same, for the projects of one view |
| `run projects --json --panes` | Adds `panes` to each open project: every pane's `paneId`, `tab`, `name`, `cwd`, `routine`, whether it is idle or holds an agent, and what is `running` |

Typical questions and where the answer is:

- *Which projects have work to commit or push?* `changes` is neither `clean` nor `null`.
- *What is running right now?* `--panes`, then the panes whose `isIdle` is false.
- *Where is project X and what can it run?* its `path`, and `tabs[].routines`.
- *Which projects are open, and which have an agent working?* `workspace` is not `null`; `workspace.agents[].status`.

`status` is one of `open`, `focused`, `here`, `closed`, `no herdr`, `stray`.
The output reflects the moment it is asked; nothing is cached.

## Acting from a session

A Claude session in a pane can answer "where am I" and open things without asking the person. `run` says what
exists and builds workspaces; the multiplexer's own skill (`rex` or `herdr`) drives a pane that is already there.

**Where am I.** One call, `run projects --json`:

| Question | Where the answer is |
|---|---|
| Which machine am I on? | `host` (this machine's name). Rows with `machine: "local"` are on it; any other value is a saved machine's label, listed in `machines` |
| Which project is this session in? | `here`: the project whose workspace this terminal is in. Its row has `status: "here"` and its `path`. `null` means the terminal is in no project's workspace |
| Which multiplexer? | `mux`. Do not guess from the environment: `run` already did |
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
| One way of working | `run -p <path> project start <profile>` |
| Every routine | `run -p <path> project start` |
| One pane | `run -p <path> workspace init <label> --all --no-focus --start --only <tab/pane>` on a workspace not yet open; on an open one, type `run routine <name>` into that pane with the multiplexer's skill, after checking in `--panes` that it is idle |
| See what would start | add `--dry-run` to `project start` |

**Show it to the person**: `run workspace attach <label>` moves the screen to that workspace. Do it only when they
asked to go there; building never needs it.

**Close one**: `run workspace terminate <label>`. It kills what runs in its panes: ask first, and never the `here` one.

**On another machine** (`machine` is not `local`): the same commands run there over SSH, in the project's folder,
naming the multiplexer because an SSH command is in no terminal: `ssh <host> 'run -p <path> rex init <label> --all
--no-focus'` (or `herdr`). An SSH command has a bare PATH: when `run` or `rex` is not found, prefix the PATH the
way the dashboard does (`$HOME/.deno/bin`, `/opt/homebrew/bin`, and for Rex the folder of its bundled `rex`).
Reading, typing into and closing a Rex session there go from here with `rex -S <label> …`.

**Before acting on a project that is not this session's own**, look at its row: an agent already `working` there
(`workspace.agents`) owns it. Hand the task over instead of typing into its panes.

## Other machines

The table also lists the projects of every machine the multiplexer in use has
saved, with that machine's label in MACHINE: in herdr, `herdr machine add
<ssh-host>`; in Rex, a host with an SSH address, `rex hosts add <label>
ssh://<ssh-host>`. Opening one builds its workspace **on that machine**: its
panes and routines run there, and the multiplexer shows it under that machine.

- **How it reads them:** this machine runs `run projects --json` on the other one over SSH, about every 10 seconds, and merges the answer. So the other machine needs `run` (0.20 or later for Rex), the same multiplexer and its projects. `ssh <host> run upgrade` brings its `run` up to date.
- **How it acts:** Open runs `run herdr init` or `run rex init` there, over SSH. Close, the pane view and starting a routine go from this machine: `herdr --machine <label>`, or `rex -S <label>`. In Rex what is open there is also read from here, and a session belongs to a project by its label. **Close others** only closes workspaces on the machines its targets are on.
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
| `status` | its STATUS is one of these: `open` (which also takes `focused` and `here`), `closed`, `no herdr`, `stray` |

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
- The workspace is described under `rex` or `herdr`: same shape, and one of them is enough for both (see *herdr or Rex*). Fetch the schema before editing it: `https://raw.githubusercontent.com/ghostmind-dev/run/refs/heads/main/meta/schema.json`.

## Routines

`run routine <name>` runs the entry from the `routines` of the `meta.json` in
the current folder. With no name it asks which one.

- **There is no shell.** The command is split on spaces. Anything with `cd`, `&&`, pipes, quotes or redirects goes in `scripts/<name>.sh`, and the routine is `bash scripts/<name>.sh`.
- `run routine a b` runs several routines at once. A routine cannot call other routines by name.
- **Global routines**: `run -g routine <name>` runs a routine of `~/.config/run/meta.json`, from any folder. It runs in `~/.config/run`, so a routine that needs another folder goes in a script. Each machine has its own file (setup, starting the day's tools).

## herdr or Rex

A workspace is built in herdr or in Rex, two terminal multiplexers. Which one is the person's choice, and it can change from one day to the next: both can be installed, and a project can be open in both at once. Nothing in `run` prefers one, except that outside both (over SSH, in a script) it takes herdr. In Rex a workspace is a
session, a tab is a window and a pane is a block.

- **Which one is used:** `run projects`, `run project …` and `run workspace …` use the multiplexer the terminal runs in: herdr inside herdr (`HERDR_ENV=1`, even when herdr itself runs in a Rex terminal), Rex inside Rex (`REX_BLOCK`), herdr anywhere else. A workspace open in the other multiplexer is not shown: `RUN_MUX=rex run projects` from a herdr terminal reads Rex. `RUN_MUX=herdr` or `RUN_MUX=rex` overrides the detection.
- **Naming one:** `run herdr …` and `run rex …` take the same subcommands as `run workspace …` (alias `run ws`) and always use their own. Write `run workspace …` in instructions and in new routines, so they work in both; a routine written `run rex init …` or `run herdr init …` always opens in that one.
- **meta.json:** `herdr` and `rex` are two keys with the same shape. A meta.json with only one of them is used for both: a `rex` block opens in herdr unchanged, and the other way round. Write one block; add the second only when the two workspaces must differ. When editing a project, keep the key it already uses.
- **Other machines:** herdr's saved machines in herdr, Rex's hosts with an `ssh://` address in Rex (`rex hosts add m1 ssh://m1`). The machine lists its folders itself (`run projects --json` over SSH, so it needs `run` and key-based SSH); in Rex its sessions, panes, typing and closing go from here through `rex -S <host>`, and a session is matched to a project by its label. Opening a closed project there runs `run rex init` on that machine, which needs `run` 0.20.0 or later on it.
- **What Rex lacks:** project colours (`run rex colors` says so) and `focused` (Rex does not say which session is on screen: the dashboard's own session reads `here`, the others `open`). `run rex attach <label>` switches the Rex app to that session; with no label it does nothing, because Rex is the terminal.
- **`run projects --json`** names the multiplexer it read in `mux`.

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
| `… --start --only <tab/pane,...>` | Starts only those panes; the tab is named as the multiplexer shows it, with its app prefix |
| `… --start --profile <name>` | Starts only the panes whose `profiles` include that name |
| `… --reset` | Closes the workspace first |
| `… --no-focus` | Ignores a workspace's `"focus": true`: you stay where you are. The dashboard always passes it |
| `run workspace attach [label]` | herdr: attaches the terminal, on that workspace when named. Rex: switches the app to that session |
| `run workspace terminate <label>` | Closes it |
| `run workspace list` | Lists open workspaces |
| `run herdr colors [on\|off]` | Shows or hides every project's colour in herdr's sidebar. **With no argument it toggles**, so pass `on` or `off` unless a toggle is what was asked |

To close every workspace and rebuild only some (after a restart of the Mac, or "close everything and give me X"), use the `reset` skill (`/run:reset`), not `--reset` one workspace at a time.

### Starting later, without restarting

`run project` acts on the project of the current folder (`run projects` is all of
them). A workspace opened empty can be started afterwards, and a second profile added
to a first, from anywhere inside the project:

| Command | Effect |
|---|---|
| `run project start <profile>` | Opens the workspace or adds the tabs it lacks (like `init --all --no-focus`), then types each routine of that profile into its pane, **only if the pane is idle**. A pane already running something (a database two profiles share) is left as it is |
| `run project start` | The same for every routine |
| `… --dry-run` | Says what would start, types nothing |
| `run project status` | Each pane that names a routine: running (and what), idle, or not open, with its profiles |

`init --start` only starts panes of the tabs it creates; `run project start` is the one
that works on a workspace already open.

### Project colours (herdr only)

Rex shows no project colours: `color` is kept in the block and ignored there. In herdr, a project can have a colour: a small `■` beside its workspace in herdr's sidebar.

- **Set it** with `"color"` on the workspace in the project's own `meta.json`, next to `label`: `red`, `orange`, `yellow`, `green`, `teal`, `blue`, `purple` or `pink`. Any other value is ignored.
- **Switch all of them** with `run herdr colors on` or `run herdr colors off`. The choice is kept (`colors` in `~/.config/run/projects.json`) and applies at once to every open workspace; a workspace built later follows it. `on` prints how many open workspaces were marked.
- **There is no command to read the state**: `run herdr colors` alone changes it. Read `colors` in `~/.config/run/projects.json` instead (absent means on).
- **How it reaches herdr:** `run` reports one token per workspace through herdr's API (`herdr workspace report-metadata <id> --source run --token color_<name>=■`, and `--clear-token color_<name>` for the others). herdr only paints a token its own config names, so `~/.config/herdr/config.toml` must list the `$color_*` tokens with their colours under `[ui.sidebar.spaces]`; after editing it, `herdr server reload-config`.
- **A colour does not show**: colours are off, the value is not one of the eight, the workspace's label matches no project, or herdr's config lacks that `$color_*` token.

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

## Background dev

`run dev` runs a project's dev watchers (`skaffold dev`) with no visible tab per app. They live in the project's own workspace, the one named after the project, which the multiplexer keeps running with no window attached. Run it on the machine where the dev cluster is (`ssh <host> run dev up <project>` from another one).

| Command | What it does |
|---|---|
| `run dev up <project>` | Starts each app's dev routine. An app already running is left alone; one whose watcher stopped is started again. `--profile <name>` and `--only <app,...>` narrow it; `--dry-run` shows the list; `--all` does every project that has dev routines |
| `run dev status [project]` | Per app: `running`, `error` (running, and the last 30 lines of output hold an error), `stopped` or `down`. With no project: one line per project, `3/8`. `--json` |
| `run dev logs <project> <app>` | The end of the watcher's output (`--lines <n>`, `--follow`) |
| `run dev down <project>` | Presses Ctrl-C in each watcher. `--only` stops some. The pods stay in the cluster |

- **Which routines:** the panes of the project's `meta.json` files that name a routine called `dev_keep` or `dev`. Nothing else is configured: a pane naming `extension_start`, `mobile_local_device` or `console` is never started.
- **An app's name** is its tab's label (its pane's name when two dev panes share a tab). `run dev status <project>` lists them.
- **Order:** apps in a folder called `db` start first. Nothing waits for the database to be ready.
- **One workspace per project, one watcher per app.** `run dev` and `run workspace init` share the workspace:
  - *Workspace closed:* `run dev up` creates it with one tab per app, each holding the one pane its routine names.
  - *Workspace already built by `run workspace init`:* `run dev up` types the routine into the pane that names it, exactly as `run project start` does, and `run project status` shows the same panes.
  - *Dev already running, then `run workspace init <label> --all`:* it adds the tabs the workspace lacks (a `claude` tab, a shell) and skips the tabs that exist, so the extra panes of an app's tab (a console beside the server) are not added.
- **`down` closes the workspace only when it holds nothing but dev panes.** With a Claude tab or a shell in it, the workspace stays and its dev panes go idle.
- **A `<project>-dev` workspace from run 0.21.0** is read as it is by `status`, `logs` and `down`. `run dev up <project>` renames it to the project's name and names its panes, without touching the watchers.
- The dashboard's DEV column and the `dev` field of `run projects --json` give the same count, `8/8`, re-read about every 50 seconds.
