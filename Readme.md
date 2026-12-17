# @ghostmind/run

`run` operates a folder full of projects from the terminal. It has four commands:

| Command | What it does |
|---|---|
| `run projects` | A full-screen dashboard: every project, its workspace, its git state. Open, start and close workspaces from it |
| `run routine <name>` | Runs a named command from the folder's `meta.json` |
| `run workspace …` | Builds and closes workspaces from the command line. `run rex …` is a second name for the same commands |
| `run kit` | A control panel for Claude: plugins, skills, agents and MCP servers, searched, inspected, turned on or off everywhere or per project |

Everything `run` knows comes from a `meta.json` file in each project.

- [Install](#install)
- [Quick start](#quick-start)
- [The dashboard](#the-dashboard)
- [Other machines](#other-machines)
- [Views](#views)
- [For scripts and agents](#for-scripts-and-agents)
- [Settings](#settings)
- [Routines](#routines)
- [Workspaces](#workspaces)
- [meta.json reference](#metajson-reference)
- [Command reference](#command-reference)
- [Claude skill](#claude-skill)

## Install

`run` needs [Deno](https://deno.com) 2. The dashboard and the workspace commands also need [Rex](https://www.superlogical.com/rex) and `git` on the PATH.

```bash
deno install --allow-all --global --name run jsr:@ghostmind/run/cmd
```

Or from npm, which installs a `run` launcher for the JSR release of the same version (it still needs Deno):

```bash
npm install --global @ghostmind-dev/run
```

Tell `run` where your projects are, in your shell profile:

```bash
export RUN_PROJECT=/path/to/projects
```

Without it, `run projects` uses the folder it is started from.

To upgrade, run `run upgrade`. It finds how `run` was installed (JSR or npm), installs the latest release the
same way, then updates the Claude plugin. `run upgrade --check` only says whether a newer release is out. A `run`
installed from a checkout runs its source, so `git pull` there is its upgrade.

## Quick start

1. Give a project a `meta.json` at its root:

   ```json
   {
     "id": "aB3dE6gH9jK2",
     "name": "music",
     "type": "project",
     "routines": { "dev": "npm run dev" },
     "rex": {
       "workspaces": [{
         "label": "music",
         "tabs": [{
           "label": "dev",
           "prefix": false,
           "layout": "compact",
           "compact": {
             "type": "vertical",
             "panes": [
               { "name": "server", "routine": "dev" },
               { "name": "shell" }
             ]
           }
         }]
       }]
     }
   }
   ```

2. Run `run projects` in a Rex pane. The project is listed as `closed`.
3. Press `enter` on it (the Open button). Untick the routines you do not want with `space`, then `enter` to start the rest.

The workspace is built in the background with two panes, and `npm run dev` is running in the first.

## The dashboard

`run projects` lists every project under the root and refreshes every 2 seconds.

A **project** is a folder whose `meta.json` has `"type": "project"`. Folders with `"type": "app"` below it are its apps: they are counted, not listed. The scan goes four folders deep.

### Columns

| Column | Meaning |
|---|---|
| NAME | The `name` of the project's `meta.json` |
| MACHINE | `local`, or the label of the saved Rex host the project is on; see [Other machines](#other-machines) |
| FOLDER | The top-level folder it sits in |
| ORG | The GitHub organization or user its repository is pushed to, from the `origin` remote. `none`: no repository, or no remote yet |
| BRANCH | The checked-out git branch. `no git`: not a repository. `<name> (local)`: no remote. `<sha> detached`: no branch |
| CHANGES | A number: uncommitted files. `↑n`: commits not pushed. `↓n`: commits not pulled, as of the last fetch. `clean`: nothing pending. `-`: no repository |
| STATUS | See below |
| TABS, PANES | The size of the open workspace |
| AGENTS | How many coding agents in the workspace are working, out of how many it holds (`1 of 2`). `-`: none |
| APPS | How many apps the project has |
| GROUPS, TAGS | From the project's `meta.json`. TAGS lists the tags in `meta.json` order, as many whole ones as fit, then `+n`: click the tags or press `i` to see them all |

### Status

Status says what Rex holds.

| Status | Meaning |
|---|---|
| `open` | The project has a workspace open |
| `here` | Open, and it is the workspace the dashboard runs in. It is never closed from the dashboard |
| `closed` | No workspace |
| `offline` | The project is on another machine that does not answer right now |
| `no workspace` | The project defines no workspace |
| `stray` | An open workspace whose label matches no project |

A workspace belongs to a project by its **label**. Changing folder inside a pane changes nothing.

### Buttons

Move between buttons with `tab` or the left and right arrows, press with `enter`, or click.

| Button | Effect |
|---|---|
| **Open** | Builds the workspace of each closed target, in the background. It never switches you to it. On a project that is already open, it shows its panes |
| **Close** | Closes the workspace, which stops everything running in its panes. Asks first |
| **Close others** | Closes every open workspace except the targets and `here`, strays included. Asks first |

The **target** is the row under the cursor, or every marked row when some are marked.

When an Open builds a workspace whose panes name a routine, the dashboard lists them, all ticked, and asks which to start: `space` ticks or unticks the one under the cursor, `a` ticks or unticks them all, `enter` (or `y`) opens and starts the ticked ones, `n` opens the panes empty. When panes name profiles, `p` (or the left and right arrows) steps through them, ticking exactly the routines of each one.

### Keys

| Key | Action |
|---|---|
| up, down, `j`, `k`, wheel | Move. A click selects a row |
| `enter` | Press the focused button. `1`, `2`, `3` press a button directly |
| `space` | Mark a row. `A` marks every row in view |
| `v` | Pick a saved view. `[` and `]` step through them, `0` returns to all projects |
| `t` | Pick a tag or a group: `enter` narrows the table to it, `o` opens all its closed projects |
| `a` | Only open projects |
| `/` | Search by name, folder, tag or group |
| `o` | Sort by the next column, then by none; `O` reverses the direction. A click on a column title does the same, in the table and in the pane view |
| `esc` | Clear the search, the tag or group, and the marks. The view stays |
| `,` | Choose the columns of the screen in view |
| shift+`,` | Theme and other settings of the whole dashboard |
| `T` | Next theme |
| `r` | Rescan the folders and reread the settings file |
| `R` | Restart the dashboard, picking up a new version of `run` |
| `?` | List every key |
| `q` | Quit |

### Inside a project: its processes

`enter` or `d` on a project shows its processes, the same screen `run project` opens: each one's state and health, a pulse of what it wrote in the last 30 seconds, and its log. `s` start, `x` stop, `r` restart, `/` filter the log, `b` open the last address it printed, `c` copy, `enter` the whole log, `T` theme, `esc` back to the projects.

A process is defined in a `processes` block of `meta.json`, with optional `health` (a URL, a port or a command that says it works), `restart` (`on-failure` by default: a crash is restarted with a growing wait, five times) and `after` (the processes that must be up first).

## Other machines

The dashboard also lists the projects of every host saved in Rex with an SSH address, so local and remote work sit in one table.

```bash
rex hosts add workbox ssh://workbox      # once: save the SSH machine in Rex
```

Each of its projects then appears with `workbox` in the MACHINE column. Opening one builds its workspace on that machine: the panes and routines run there, and Rex shows the session under that host.

- **What the other machine needs:** `run` 0.23 or later, Rex, and its projects under its own `RUN_PROJECT`. `ssh workbox run --version` must work without a password.
- **How it works:** this machine runs `run projects --json` there over SSH about every 10 seconds to list its folders, reads its sessions with `rex -S workbox`, and sends Open as a command to run there.
- **When it does not answer:** its rows stay, dimmed, with status `offline`, and cannot be acted on. The header shows which machines are online.
- **Close others** never closes a workspace on a machine its targets are not on.
- **The pane view (`p`) works there too:** it lists the panes of a project on another machine and starts their routines, through `rex -S`. It refreshes a little slower than a local one.

## Views

A view is a saved rule for which projects the table lists. Use views to keep a long list down to what you are working on. The header always names the view in force. `all`, every project, is the default one and cannot be deleted.

Views are written in the settings file, `~/.config/run/projects.json`. The dashboard applies and deletes them; it does not create them. In the views list, `e` opens the file.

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
| `tags` | It has at least one of these tags |
| `groups` | It belongs to at least one of these groups |
| `folders` | It sits in one of these top-level folders |
| `machines` | It is on one of these machines: `local`, or a saved machine's label |
| `orgs` | Its repository is pushed to one of these organizations or users. `none` takes the projects with no remote |
| `openOnly` | It has a workspace open |
| `changes` | `"pending"`: it has uncommitted files or commits to push or pull. `"uncommitted"`: it has uncommitted files; commits waiting to be pushed or pulled do not count. `"clean"`: it has none of these. A folder with no repository passes neither |
| `status` | Its STATUS is one of these: `open` (which also takes `here`), `closed`, `no workspace`, `stray` |

A project is listed when it passes every rule the view gives. A rule left out lets everything through.

- **Apply:** `]` or `[` to step through the views, or `v` to pick one.
- **Back to everything:** `0`.
- **It stays applied.** Searching with `/`, `a` and `t` only look inside the view, and `esc` does not remove it.
- **Start in one:** `"startView"` in the file, or `run projects --view <name>`.
- **Check one:** `run projects --list --view <name>` prints exactly what it lists.

## For scripts and agents

`run projects --json` prints everything the dashboard knows, as JSON: each project's name, status, path, folder, organization and repository, branch, changes, tags, groups, apps, routines, workspace tabs and open workspace. Add `--view <name>` to limit it to a saved view, and `--panes` to include what every pane of the open projects is running.

```bash
# projects with something to commit or push
run projects --json | jq -r '.projects[] | select(.changes != "clean" and .changes != null) | .name'
```

## Settings

`~/.config/run/projects.json` holds what the dashboard remembers:

| Key | Set with | Meaning |
|---|---|---|
| `theme` | `T`, or shift+`,` | `navy`, `paper`, `forest`, `graphite`, or `terminal` (follows the terminal's own colours) |
| `panes` | `f` in the pane view, or shift+`,` | Whether the pane view opens by tab (`tabs`) or as one list (`flat`) |
| `hidden` | `,` on each screen | The columns left out, per screen: `projects`, `tabs`, `panes`, `flat` |
| `hiddenNarrow` | `,` on each screen, in a terminal under 72 columns | The same, for a narrow terminal such as a phone. It starts with NAME, CHANGES and STATUS only, and the header drops the key hints (`?` lists them) |
| `sort` | `o`, `O`, or a click on a column title | The column each screen is sorted by |
| `views`, `startView` | Editing the file | See [Views](#views) |

## Routines

A routine is a named command in a folder's `meta.json`:

```json
"routines": {
  "dev": "skaffold dev",
  "migrate": "bash scripts/migrate.sh"
}
```

`run routine dev` runs it from that folder. With no name, `run routine` asks which one.

`run -g routine <name>` runs a routine of the machine's own `~/.config/run/meta.json` instead (setting it
up, starting the day's tools), from any folder. See [The global meta.json](#the-global-metajson).

- **There is no shell.** The command is split on spaces. Anything with `cd`, `&&`, pipes, quotes or redirects belongs in a script: write `scripts/migrate.sh` and make the routine `bash scripts/migrate.sh`.
- `run routine a b` runs several routines at once.
- `run -p <folder> routine <name>` runs a routine of another folder.

### The global meta.json

`run -g <command>` (`--global`) works with `~/.config/run/meta.json` instead of the current folder's, for
every command: `run -g routine morning`, `run -g workspace init home`, `run -g workspace start`. Each machine has
its own. It is the same as `run -p ~/.config/run <command>`, so commands run in that folder. Without the
flag the global file is never read, and a folder without a `meta.json` says so. The flag also goes after
the command: `run routine -g morning`.

## Workspaces

One project is one workspace, named by `label`: a [Rex](https://www.superlogical.com/rex) session, where a tab is a window and a pane is a block. The project's `meta.json` and each of its apps' contribute tabs to it, under the `rex` key. `run` up to 0.22 also read a `herdr` key; it no longer does.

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
          { "name": "logs" },
          { "name": "shell", "description": "ad-hoc commands" }
        ]
      }
    }]
  }]
}
```

- **Compact types:** `single` (1 pane), `vertical` and `horizontal` (2), `main-side` (3), `two-by-two` (4).
- **Folder:** a pane starts in the folder of the `meta.json` that defines its tab.
- **`routine`:** the routine the pane usually runs. One per pane. It only runs when asked: `--start` on the command line, or `y` in the dashboard.
- **`profiles`:** on a pane that names a routine: the profiles it is part of, as names without spaces (`["web", "mobile"]`). A profile is a set of routines started together, across the project's apps. Pick one in the Open question, or with `--profile`.
- **`prefix`:** `false` keeps the tab's label as written; otherwise it is prefixed with the app's name.
- **`focus`:** on a pane or a tab, it chooses what is active inside the workspace and never moves you there. On the workspace itself, it takes you to it when built from the command line.
- **`color`:** on the workspace, next to `label`: the project's colour, one of `red`, `orange`, `yellow`, `green`, `teal`, `blue`, `purple`, `pink`. `run` paints nothing with it: it is there for a tool that shows a colour beside the session.

The full schema, with the `sections` and `grid` layouts, is in [`meta/schema.json`](meta/schema.json).

## meta.json reference

| Key | Meaning |
|---|---|
| `id` | A random identifier, 12 characters |
| `name` | The name shown in the dashboard |
| `type` | `project` at the root of a project, `app` for a service below it |
| `description` | What it is |
| `tags` | Words describing the project |
| `groups` | Names of the sets of projects it is worked on with, wherever their folders are |
| `routines` | Named commands; see [Routines](#routines) |
| `rex` | The workspace; see [Workspaces](#workspaces) |
| `processes` | The app's processes, which `run process start` starts in the runner with no pane: `{ "dev": { "routine": "dev_keep", "profiles": ["web"] } }`. `auto: false` keeps one for when it is named |
| `port` | The port the app uses |

## Command reference

```
run [options] [command]

  -v, --version              show version information
  -p, --path <path>          run the command as if started in that folder
  -g, --global               use ~/.config/run/meta.json instead of the folder's
  -c, --cible <env context>  legacy: load .env.<context> (being removed)
  -e, --env <env path>       legacy: folder to load .env files from (being removed)
```

```
run projects [options]

  --root <path>   folder holding the projects (default: $RUN_PROJECT, else the current folder)
  --list          print the table once instead of opening the dashboard
  --json          print everything the dashboard knows as JSON, for scripts and agents
  --panes         with --json: add what each pane of the open projects runs
  --view <name>   start in a saved view (default: startView in the settings file)
  --theme <name>  navy, paper, forest, graphite or terminal (default: the last one chosen)
  --dry-run       show what each action would do without doing it
```

```
run project                               the processes of the current folder's project: what runs, the logs,
                                          start and stop; the same application as run projects, in any terminal

run workspace start [label] [profile] [--dry-run]
                                          type the routines a workspace's panes name into them: one profile, or all;
                                          opens the tabs it lacks, types only into idle panes (what runs is left alone)
run workspace status [label]              what each pane that names a routine is running
```

```
run workspace init <label> [options] build the workspace; tabs that exist are skipped

  --all        build from every meta.json of the project
  --start      type each new pane's routine into it
  --only <panes>  with --start: only these panes, as tab/pane, comma-separated
  --profile <name>  with --start: only the panes in this profile
  --reset      close the workspace first
  --no-focus   stay on the current workspace whatever the config says

run workspace attach <label>        switch the Rex app to a workspace
run workspace terminate <label>     close a workspace
run workspace list                  list open workspaces
```

```
run routine [name...]               run routines of the current folder
```

```
run process start|down|status|logs|restart a project's processes, kept running by the runner with no pane:
                                    the `processes` blocks of its meta.json files
run project                         the processes panel of this folder's project: list, logs, start, stop
run sync [project] [--done]         fetch every project and fast-forward the clean, closed ones that are
                                    behind; --done lists what is not on the remote and changes nothing
run upgrade [--check]               install the latest release the way run was installed (JSR or npm), then
                                    update the Claude plugin; --check only compares versions
```

## Troubleshooting

| What you see | Why |
|---|---|
| A project is missing from the dashboard | Its root `meta.json` lacks `"type": "project"`, or it sits more than four folders below the root |
| A workspace shows as `stray` | Its label matches no project's workspace label, or its project's folder is gone |
| A routine fails on `&&` or prints nothing | It needs a shell: move it to a script |
| Routines did not start | They start only when a workspace is built with `--start` or with `y` in the dashboard, and only in panes created by that build |
| A view lists nothing | Its rules are combined with *and*. Check the spelling with `run projects --list` |

## For an agent: `run mcp`

`run mcp` serves `run` to an agent over stdio, as an MCP server. Nothing listens on a port: the agent starts the command and talks to it over stdin and stdout, and it ends when the agent closes it.

```bash
claude mcp add run --scope user -- run mcp --root /Volumes/Projects
# the `run` of another machine, through SSH
claude mcp add run-m1 --scope user -- ssh m1 run mcp --root /Volumes/Projects
```

| Tool | Same as |
| --- | --- |
| `projects_list` | `run projects --json` |
| `process_status` | `run process status [project] --json` |
| `process_logs` | `run process logs <project> [process] --json` |
| `process_start`, `process_stop`, `process_restart` | `run process start`, `stop`, `restart`, for one named project |
| `routine_list`, `routine_run` | the `routines` of a folder's `meta.json`, and `run routine` there |
| `sync` | `run sync --json` |

Each tool runs the command it stands for and returns what it printed. The server also serves the skills below (the MCP skills extension, at `skill://run/SKILL.md` and `skill://processes/SKILL.md`), so an agent that has the server has the skills of the same version.

## Claude skill

The repository ships a Claude plugin with two skills:

- **`run`** teaches an agent the dashboard, views, routines, workspaces and `meta.json`.
- **`reset`** (`/run:reset`) starts the workspaces again from nothing: it closes every workspace, keeps or builds the
  `run` hub, then builds only the projects asked for, with nothing started, one profile (`relay:mobile`) or
  every routine (`relay:all`). Use it after a restart of the Mac, when the workspaces no longer know their
  project.

```
/plugin install run --marketplace ghostmind-dev/run
```

## License

MIT
