# @ghostmind/run

`run` operates a folder full of projects from the terminal. It has four commands:

| Command | What it does |
|---|---|
| `run projects` | A full-screen dashboard: every project, its herdr workspace, its git state. Open, start and close workspaces from it |
| `run routine <name>` | Runs a named command from the folder's `meta.json` |
| `run workspace …` | Builds and closes workspaces from the command line, in herdr or Rex, whichever the terminal runs in. `run herdr …` and `run rex …` name one |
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
- [herdr or Rex](#herdr-or-rex)
- [Herdr workspaces](#herdr-workspaces)
- [meta.json reference](#metajson-reference)
- [Command reference](#command-reference)
- [Claude skill](#claude-skill)

## Install

`run` needs [Deno](https://deno.com) 2. The dashboard and the `herdr` commands also need `herdr` and `git` on the PATH.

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
     "herdr": {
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

2. Run `run projects` in a herdr pane. The project is listed as `closed`.
3. Press `enter` on it (the Open button). Untick the routines you do not want with `space`, then `enter` to start the rest.

The workspace is built in the background with two panes, and `npm run dev` is running in the first.

## The dashboard

`run projects` lists every project under the root and refreshes every 2 seconds.

A **project** is a folder whose `meta.json` has `"type": "project"`. Folders with `"type": "app"` below it are its apps: they are counted, not listed. The scan goes four folders deep.

### Columns

| Column | Meaning |
|---|---|
| NAME | The `name` of the project's `meta.json` |
| MACHINE | `local`, or the label of the saved herdr machine the project is on; see [Other machines](#other-machines) |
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

Status only describes herdr.

| Status | Meaning |
|---|---|
| `open` | The project has a workspace open in herdr |
| `focused` | Open, and it is the workspace on screen |
| `here` | Open, and it is the workspace the dashboard runs in. It is never closed from the dashboard |
| `closed` | No workspace |
| `offline` | The project is on another machine that does not answer right now |
| `no herdr` | The project defines no workspace |
| `stray` | A herdr workspace whose label matches no project |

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
| `p` | Show the panes of an open project |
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

### The panes of an open project

`p` on an open project lists its tabs. Each line shows how many panes the tab has, how many name a routine, and how many are running something.

- `enter` goes into a tab and lists its panes: the routine each one names, and what is running in it now (`idle`, a command, or an agent and its state).
- `f` switches to one list of every pane, and back.
- `s` starts the selected line: a pane's routine, or every pane of a tab. `S` starts every idle pane that names a routine.
- `enter` on a pane lists the routines of the `meta.json` its tab comes from, and runs the one you pick.
- `esc` goes back.

Only an idle shell is ever typed into. A pane that is already running something is skipped.

## Other machines

The dashboard also lists the projects of every machine saved in herdr, so local and remote work sit in one table.

```bash
herdr machine add workbox      # once: save the SSH machine in herdr
```

Each of its projects then appears with `workbox` in the MACHINE column. Opening one builds its workspace on that machine: the panes and routines run there, and herdr shows the workspace in its sidebar under that machine.

- **What the other machine needs:** `run` 0.12 or later, `herdr`, and its projects under its own `RUN_PROJECT`. `ssh workbox run --version` must work without a password.
- **How it works:** this machine runs `run projects --json` there over SSH about every 10 seconds, and sends Open and Close as commands to run there.
- **When it does not answer:** its rows stay, dimmed, with status `offline`, and cannot be acted on. The header shows which machines are online.
- **Close others** never closes a workspace on a machine its targets are not on.
- **The pane view (`p`) works there too:** it lists the panes of a project on another machine and starts their routines, through `herdr --machine`. It refreshes a little slower than a local one.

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
| `openOnly` | It has a workspace open in herdr |
| `changes` | `"pending"`: it has uncommitted files or commits to push or pull. `"uncommitted"`: it has uncommitted files; commits waiting to be pushed or pulled do not count. `"clean"`: it has none of these. A folder with no repository passes neither |
| `status` | Its STATUS is one of these: `open` (which also takes `focused` and `here`), `closed`, `no herdr`, `stray` |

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
| `colors` | `run herdr colors` | Whether projects show their colour in herdr's sidebar; on unless `false` |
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
every command: `run -g routine morning`, `run -g herdr init home`, `run -g project start`. Each machine has
its own. It is the same as `run -p ~/.config/run <command>`, so commands run in that folder. Without the
flag the global file is never read, and a folder without a `meta.json` says so. The flag also goes after
the command: `run routine -g morning`.

## herdr or Rex

A workspace is built in [herdr](https://herdr.dev) or in [Rex](https://www.superlogical.com/rex), and both can be used side by side. In Rex a workspace is a session, a tab is a window and a pane is a block.

- `run projects`, `run project …` and `run workspace …` (alias `run ws`) use the multiplexer the terminal runs in: herdr inside herdr, Rex inside Rex, Rex anywhere else. `RUN_MUX=herdr` or `RUN_MUX=rex` overrides the detection.
- `run herdr …` and `run rex …` take the same subcommands and always use their own.
- In `meta.json`, `herdr` and `rex` are two keys with the same shape. A file with only one of them is used for both, so a project is written once. Add the second key only when the two workspaces must differ.
- Other machines: in herdr they are its saved machines (`herdr machine add`); in Rex they are its hosts with an `ssh://` address (`rex hosts add m1 ssh://m1`). Either way the machine lists its own folders with `run projects --json` over SSH; in Rex its sessions are read from here with `rex -S <host>`.
- Rex has no project colours and no `focused` status.

## Herdr workspaces

One project is one herdr workspace, named by `label`. The project's `meta.json` and each of its apps' contribute tabs to it.

```json
"herdr": {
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
- **`color`:** on the workspace, next to `label`: the project's colour, shown as a small `■` beside it in herdr's sidebar. One of `red`, `orange`, `yellow`, `green`, `teal`, `blue`, `purple`, `pink`.

### Project colours

`run herdr colors on` and `run herdr colors off` show or hide the colour of every open workspace; with no argument it toggles. The choice is kept, and a workspace built later follows it.

herdr only paints what its own config names, so `~/.config/herdr/config.toml` needs the eight tokens once (then `herdr server reload-config`):

```toml
[ui.sidebar.spaces]
rows = [
  [
    "state_icon",
    { token = "$color_red", fg = "#f7768e" },
    { token = "$color_orange", fg = "#ff9e64" },
    { token = "$color_yellow", fg = "#e0af68" },
    { token = "$color_green", fg = "#9ece6a" },
    { token = "$color_teal", fg = "#2ac3a2" },
    { token = "$color_blue", fg = "#7aa2f7" },
    { token = "$color_purple", fg = "#bb9af7" },
    { token = "$color_pink", fg = "#ff79c6" },
    "workspace",
  ],
  ["branch", "git_status"],
]
```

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
| `herdr` | The workspace; see [Herdr workspaces](#herdr-workspaces) |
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
run project start [profile] [--dry-run]   start the routines of the current folder's project: one profile, or all;
                                          opens the tabs it lacks, types only into idle panes (what runs is left alone)
run project status                        what each routine pane of the current folder's project is running
```

```
run herdr init <label> [options]    build the workspace; tabs that exist are skipped

  --all        build from every meta.json of the project
  --start      type each new pane's routine into it
  --only <panes>  with --start: only these panes, as tab/pane, comma-separated
  --profile <name>  with --start: only the panes in this profile
  --reset      close the workspace first
  --no-focus   stay on the current workspace whatever the config says

run herdr attach [label]            attach to herdr, focusing a workspace
run herdr terminate <label>         close a workspace
run herdr list                      list open workspaces
run herdr colors [on|off]           show or hide each project's colour in herdr's sidebar (no argument: toggle)
```

```
run routine [name...]               run routines of the current folder
```

```
run dev up|down|status|logs         a project's dev routines in the background, in a workspace of their
                                    own (<project>-dev): start, stop, report, read the output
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

## Claude skill

The repository ships a Claude plugin with two skills:

- **`run`** teaches an agent the dashboard, views, routines, herdr workspaces and `meta.json`.
- **`reset`** (`/run:reset`) starts herdr again from nothing: it closes every workspace, keeps or builds the
  `run` hub, then builds only the projects asked for, with nothing started, one profile (`relay:mobile`) or
  every routine (`relay:all`). Use it after a restart of the Mac, when the workspaces no longer know their
  project.

```
/plugin install run --marketplace ghostmind-dev/run
```

## License

MIT
