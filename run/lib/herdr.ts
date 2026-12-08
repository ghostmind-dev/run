/**
 * @fileoverview Herdr workspace management module for @ghostmind/run
 *
 * This module provides commands for managing predefined workspaces (tabs and
 * panes) for development workflows, in herdr or in Rex (see mux.ts: a Rex
 * session is a workspace, a window a tab, a block a pane). A project maps to
 * ONE workspace, so the sidebar shows one per project. `run herdr …` and
 * `run rex …` name their multiplexer; `run workspace …` uses the one the
 * terminal runs in. A meta.json's `herdr` and `rex` keys hold the same shape,
 * and one stands in for the other when it is missing.
 *
 * A workspace can be fully defined in a single meta.json or spread across
 * multiple meta.json files (each contributing tabs to the same workspace
 * label) and assembled with --all.
 *
 * A pane defines where it sits and carries a description documenting how the
 * team (or an AI agent) should use it. A pane may also name the routine it
 * usually runs: `run herdr init <workspace> --start` types `run routine <name>`
 * into it. Without --start every pane is an empty shell.
 *
 * Example meta.json configuration:
 * {
 *   "herdr": {
 *     "workspaces": [{
 *       "label": "my-platform",
 *       "tabs": [{
 *         "label": "dev",
 *         "layout": "compact",
 *         "compact": {
 *           "type": "main-side",
 *           "panes": [
 *             { "name": "server", "routine": "dev", "description": "long-running dev server, do not interrupt" },
 *             "logs",
 *             { "name": "execution-shell", "description": "run ad-hoc commands here" }
 *           ]
 *         }
 *       }]
 *     }]
 *   }
 * }
 *
 * @module
 */

import { $ } from 'npm:zx@8.1.0';
import {
  verifyIfMetaJsonExists,
  recursiveDirectoriesDiscovery,
  getSrc,
} from '../utils/divers.ts';
import chalk from 'npm:chalk@5.3.0';
import { discoverProjects, readSettings, saveSettings } from './projects.tsx';
import { backend, currentMux, setMux, workspacesOf, type Mux } from './mux.ts';

////////////////////////////////////////////////////////////////////////////////
// INTERFACES
////////////////////////////////////////////////////////////////////////////////

interface HerdrPane {
  name: string;
  description?: string;
  /** Routine this pane usually runs; typed into the pane by `init --start` */
  routine?: string;
  /** Profiles its routine is part of; see `init --profile` */
  profiles?: string[];
  size?: string;
  path?: string;
  env?: Record<string, string>;
  focus?: boolean;
  zoom?: boolean;
}

interface HerdrSection {
  split: 'horizontal' | 'vertical';
  size?: string;
  items: (HerdrSection | HerdrPane)[];
}

interface HerdrGrid {
  type: 'single' | 'vertical' | 'horizontal' | 'two-by-two' | 'main-side';
  panes: HerdrPane[];
}

interface HerdrCompact {
  type: 'single' | 'vertical' | 'horizontal' | 'two-by-two' | 'main-side';
  panes: (string | HerdrPane)[];
}

interface HerdrTab {
  label: string;
  /**
   * Prefix the tab label with the app name (the default). Set to false when the label already identifies the app, so a
   * workspace with many apps keeps its tab row readable.
   */
  prefix?: boolean;
  layout: 'sections' | 'grid' | 'compact';
  path?: string;
  env?: Record<string, string>;
  focus?: boolean;
  section?: HerdrSection;
  grid?: HerdrGrid;
  compact?: HerdrCompact;
}

interface HerdrWorkspace {
  label: string;
  cwd?: string;
  env?: Record<string, string>;
  focus?: boolean;
  /** Its mark in herdr's sidebar; one of COLORS */
  color?: string;
  tabs: HerdrTab[];
}

interface HerdrConfig {
  workspaces: HerdrWorkspace[];
}

////////////////////////////////////////////////////////////////////////////////
// HERDR CLI HELPERS
////////////////////////////////////////////////////////////////////////////////

const $$ = $({ verbose: false });

/**
 * Run a herdr CLI command and parse its JSON response
 */
async function herdrJson(args: string[]): Promise<any> {
  const result = await $$`herdr ${args}`.quiet();
  const output = result.stdout.trim();
  if (!output) {
    return null;
  }
  return JSON.parse(output).result;
}

// A workspace's own `focus: true` is the only thing that may move the person
// to another workspace, and `init --no-focus` switches even that off.
let isFocusAllowed = true;

/**
 * The panes whose routine --start runs, as `tab/pane`; null runs them all.
 * Set by `init --only`.
 */
let startOnly: Set<string> | null = null;

/**
 * The profile whose routines --start runs; null runs them all.
 * Set by `init --profile`.
 */
let startProfile: string | null = null;
let isFocusedOnPurpose = false;

/**
 * Find open workspaces matching a label
 */
async function findWorkspacesByLabel(label: string) {
  return (await backend().list()).filter(
    (workspace) => workspace.label === label
  );
}

////////////////////////////////////////////////////////////////////////////////
// WORKSPACE COLOURS
////////////////////////////////////////////////////////////////////////////////

/**
 * The colours a workspace can take. herdr's sidebar only styles a value it is
 * told about in its own config, so each colour is a token of its own
 * (`$color_red`...) that the config paints; a workspace holds at most one.
 */
export const COLORS = [
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'pink',
];

/** What a coloured workspace shows in the sidebar, painted by herdr */
const COLOR_MARK = '■';

/**
 * Give a workspace its colour mark in herdr's sidebar, or take it away
 */
async function reportColor(
  workspaceId: string,
  color: string | undefined
): Promise<void> {
  const args = ['workspace', 'report-metadata', workspaceId, '--source', 'run'];
  for (const name of COLORS) {
    if (name === color) {
      args.push('--token', `color_${name}=${COLOR_MARK}`);
    } else {
      args.push('--clear-token', `color_${name}`);
    }
  }
  await herdrJson(args);
}

/**
 * Show or remove the colour of every open workspace whose project names one
 */
async function applyColors(isOn: boolean): Promise<number> {
  const root = Deno.env.get('RUN_PROJECT') ?? Deno.cwd();
  const projects = await discoverProjects(root);
  const list = await herdrJson(['workspace', 'list']);
  let count = 0;

  for (const workspace of list?.workspaces ?? []) {
    const color = projects.find(
      (project) => project.label === workspace.label
    )?.color;
    const isKnown = !!color && COLORS.includes(color);
    await reportColor(workspace.workspace_id, isOn && isKnown ? color : undefined);
    if (isOn && isKnown) count++;
  }

  return count;
}

////////////////////////////////////////////////////////////////////////////////
// HELPER FUNCTIONS
////////////////////////////////////////////////////////////////////////////////

/**
 * Resolve a path relative to a base directory
 * @param path Path to resolve (absolute if starts with /, relative otherwise)
 * @param basePath Base directory for relative paths
 * @returns Resolved absolute path
 */
function resolvePath(path: string | undefined, basePath: string): string {
  if (!path) {
    return basePath;
  }

  // If path starts with /, it's absolute
  if (path.startsWith('/')) {
    return path;
  }

  // Otherwise, it's relative to basePath
  return `${basePath}/${path}`;
}

////////////////////////////////////////////////////////////////////////////////
// GRID LAYOUT HELPER FUNCTIONS
////////////////////////////////////////////////////////////////////////////////

// Define expected pane counts for each grid type
const GRID_PANE_COUNTS: Record<HerdrGrid['type'], number> = {
  single: 1,
  vertical: 2,
  horizontal: 2,
  'two-by-two': 4,
  'main-side': 3,
};

// Auto-fill missing panes for a grid configuration
function autoFillGridPanes(grid: HerdrGrid): HerdrPane[] {
  const expectedCount = GRID_PANE_COUNTS[grid.type];
  const currentCount = grid.panes.length;

  if (currentCount > expectedCount) {
    console.log(
      chalk.yellow(
        `⚠️  Grid '${grid.type}' expects ${expectedCount} panes, but ${currentCount} were defined. Using first ${expectedCount} panes.`
      )
    );
    return grid.panes.slice(0, expectedCount);
  }

  if (currentCount < expectedCount) {
    console.log(
      chalk.yellow(
        `⚠️  Grid '${
          grid.type
        }' expects ${expectedCount} panes, found ${currentCount}. Auto-filling ${
          expectedCount - currentCount
        } panes.`
      )
    );

    const filledPanes = [...grid.panes];
    for (let i = currentCount; i < expectedCount; i++) {
      filledPanes.push({ name: `pane-${i}` });
    }
    return filledPanes;
  }

  return grid.panes;
}

// Resolve a pair of complementary sizes. A pane's configured size wins; the
// other side gets the complement; with neither configured, use the default.
function pairSizes(
  a: string | undefined,
  b: string | undefined,
  defaultA: number = 50
): [string, string] {
  const parse = (size: string) => parseInt(size.replace('%', ''), 10);
  const aPct = a ? parse(a) : b ? 100 - parse(b) : defaultA;
  const bPct = b ? parse(b) : 100 - aPct;
  return [`${aPct}%`, `${bPct}%`];
}

// Convert grid configuration to section hierarchy for processing.
// Default proportions can be overridden with a `size` on any pane; the
// opposite pane of the pair gets the complement automatically.
function gridToSection(grid: HerdrGrid): HerdrSection {
  const panes = autoFillGridPanes(grid);

  switch (grid.type) {
    case 'single':
      return {
        split: 'horizontal',
        items: [panes[0]],
      };

    case 'vertical': {
      const [first, second] = pairSizes(panes[0].size, panes[1].size);
      return {
        split: 'vertical',
        items: [
          { ...panes[0], size: first },
          { ...panes[1], size: second },
        ],
      };
    }

    case 'horizontal': {
      const [first, second] = pairSizes(panes[0].size, panes[1].size);
      return {
        split: 'horizontal',
        items: [
          { ...panes[0], size: first },
          { ...panes[1], size: second },
        ],
      };
    }

    case 'two-by-two': {
      const [leftTop, leftBottom] = pairSizes(panes[0].size, panes[1].size);
      const [rightTop, rightBottom] = pairSizes(panes[2].size, panes[3].size);
      return {
        split: 'vertical',
        items: [
          {
            split: 'horizontal',
            size: '50%',
            items: [
              { ...panes[0], size: leftTop },
              { ...panes[1], size: leftBottom },
            ],
          },
          {
            split: 'horizontal',
            size: '50%',
            items: [
              { ...panes[2], size: rightTop },
              { ...panes[3], size: rightBottom },
            ],
          },
        ],
      };
    }

    case 'main-side': {
      const [main, side] = pairSizes(panes[0].size, undefined, 66);
      const [sideTop, sideBottom] = pairSizes(panes[1].size, panes[2].size);
      return {
        split: 'vertical',
        items: [
          { ...panes[0], size: main },
          {
            split: 'horizontal',
            size: side,
            items: [
              { ...panes[1], size: sideTop },
              { ...panes[2], size: sideBottom },
            ],
          },
        ],
      };
    }

    default:
      throw new Error(`Unknown grid type: ${grid.type}`);
  }
}

// Convert compact configuration to section hierarchy for processing.
// Compact panes are an ordered array (top-left to bottom-right); each entry is
// either just a pane name, or an object with a name and a description of how
// to use the pane (documentation, not an executed command).
function compactToSection(compact: HerdrCompact): HerdrSection {
  const paneEntries = compact.panes;
  const expectedCount = GRID_PANE_COUNTS[compact.type];

  if (paneEntries.length > expectedCount) {
    console.log(
      chalk.yellow(
        `⚠️  Compact '${compact.type}' expects ${expectedCount} panes, but ${paneEntries.length} were defined. Using first ${expectedCount} panes.`
      )
    );
  }

  // Normalize entries to HerdrPane objects, taking only what's needed
  const panes: HerdrPane[] = paneEntries
    .slice(0, expectedCount)
    .map((entry) => (typeof entry === 'string' ? { name: entry } : entry));

  // Auto-fill missing panes if needed
  if (panes.length < expectedCount) {
    console.log(
      chalk.yellow(
        `⚠️  Compact '${
          compact.type
        }' expects ${expectedCount} panes, found ${panes.length}. Auto-filling ${
          expectedCount - panes.length
        } panes.`
      )
    );

    for (let i = panes.length; i < expectedCount; i++) {
      panes.push({ name: `pane-${i}` });
    }
  }

  // Convert to the appropriate grid structure and then to section
  const grid: HerdrGrid = {
    type: compact.type,
    panes: panes,
  };

  return gridToSection(grid);
}

////////////////////////////////////////////////////////////////////////////////
// SECTION LAYOUT HELPER FUNCTIONS
////////////////////////////////////////////////////////////////////////////////

// Section-based layout helper functions
function isPane(item: HerdrSection | HerdrPane): item is HerdrPane {
  return 'name' in item;
}

function isSection(item: HerdrSection | HerdrPane): item is HerdrSection {
  return 'split' in item;
}

// The pane that will occupy an item's initial split: the item itself if it is
// a pane, otherwise the first leaf pane of the nested section
function firstLeafPane(
  item: HerdrSection | HerdrPane
): HerdrPane | undefined {
  if (isPane(item)) {
    return item;
  }
  for (const child of item.items) {
    const leaf = firstLeafPane(child);
    if (leaf) {
      return leaf;
    }
  }
  return undefined;
}

// Build a plan of split operations needed for the entire layout.
// Section split semantics: 'horizontal' = top/bottom (herdr direction 'down'),
// 'vertical' = left/right (herdr direction 'right').
// Size semantics: item.size is the percentage the NEW pane should occupy;
// herdr's --ratio is the fraction kept by the ORIGINAL pane, so ratio = 1 - size.
function buildSplitPlan(section: HerdrSection): Array<
  | {
      type: 'split';
      fromPane: number;
      direction: 'right' | 'down';
      ratio?: number;
      resultPane: number;
      pane?: HerdrPane;
    }
  | {
      type: 'assign';
      paneName: string;
      paneIndex: number;
    }
> {
  const plan: Array<any> = [];
  let nextPaneId = 1;

  function processSection(sec: HerdrSection, currentPane: number): number[] {
    const sectionPanes: number[] = [];

    if (sec.items.length === 0) {
      return sectionPanes;
    }

    // For sections, we first create all the splits for the section
    // then process each item's content in its allocated pane
    const itemPanes: number[] = [];

    // First item uses the current pane
    itemPanes.push(currentPane);

    // Create splits for remaining items
    for (let i = 1; i < sec.items.length; i++) {
      const item = sec.items[i];
      const direction = sec.split === 'horizontal' ? 'down' : 'right';
      const newPane = nextPaneId++;

      let ratio: number | undefined;
      if (item.size) {
        const newPaneFraction = parseInt(item.size.replace('%', ''), 10) / 100;
        ratio = Math.min(Math.max(1 - newPaneFraction, 0.05), 0.95);
      }

      plan.push({
        type: 'split',
        fromPane: currentPane, // Always split from the original pane
        direction,
        ratio,
        resultPane: newPane,
        // The new pane ends up hosting either the item itself (a pane) or,
        // for a nested section, the section's first leaf pane — carry that
        // config so the split can apply per-pane path/env
        pane: firstLeafPane(item),
      });

      itemPanes.push(newPane);
    }

    // Now process each item's content in its allocated pane
    for (let i = 0; i < sec.items.length; i++) {
      const item = sec.items[i];
      const itemPane = itemPanes[i];

      if (isPane(item)) {
        plan.push({ type: 'assign', paneName: item.name, paneIndex: itemPane });
        sectionPanes.push(itemPane);
      } else if (isSection(item)) {
        const nestedPanes = processSection(item, itemPane);
        sectionPanes.push(...nestedPanes);
      }
    }

    return sectionPanes;
  }

  processSection(section, 0);
  return plan;
}

function findPaneInSection(
  section: HerdrSection,
  paneName: string
): HerdrPane | null {
  for (const item of section.items) {
    if (isPane(item) && item.name === paneName) {
      return item;
    }
    if (isSection(item)) {
      const found = findPaneInSection(item, paneName);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Resolve the section to process for a tab based on its layout mode
 */
function sectionForTab(tab: HerdrTab): HerdrSection | null {
  if (tab.layout === 'grid' && tab.grid) {
    return gridToSection(tab.grid);
  }
  if (tab.layout === 'compact' && tab.compact) {
    return compactToSection(tab.compact);
  }
  if (tab.layout === 'sections' && tab.section) {
    return tab.section;
  }
  return null;
}

////////////////////////////////////////////////////////////////////////////////
// WORKSPACE BUILDER
////////////////////////////////////////////////////////////////////////////////

/**
 * Create one tab (with its panes) inside a workspace
 */
async function createTab(
  workspaceId: string,
  tabLabel: string,
  tab: HerdrTab,
  basePath: string,
  isAppendMode: boolean,
  start: boolean
): Promise<void> {
  const tabPath = resolvePath(tab.path, basePath);

  if (!isAppendMode) {
    console.log(chalk.gray(`    📁 Creating tab: ${tabLabel}`));
  }

  const mux = backend();
  const created = await mux.createTab(
    workspaceId,
    tabLabel,
    tabPath,
    tab.env ?? {}
  );
  const rootPaneId = created.pane;
  const tabId = created.tab;

  const sectionToProcess = sectionForTab(tab);
  if (!sectionToProcess) {
    return;
  }

  if (!isAppendMode && tab.layout !== 'sections') {
    const layoutType =
      tab.layout === 'grid' ? tab.grid?.type : tab.compact?.type;
    console.log(
      chalk.gray(`      📐 Creating ${tab.layout} layout: ${layoutType}`)
    );
  }

  // Build and execute the split plan. pane ids are stable strings,
  // so planned pane ids map directly to real ids with no renumbering.
  const plan = buildSplitPlan(sectionToProcess);
  const paneIds = new Map<number, string>();
  paneIds.set(0, rootPaneId);
  const paneMap = new Map<string, string>();

  for (const op of plan) {
    if (op.type === 'split') {
      const fromPaneId = paneIds.get(op.fromPane);
      if (!fromPaneId) {
        throw new Error(`Split plan referenced unknown pane ${op.fromPane}`);
      }

      // Per-pane path/env override the tab defaults for the new pane
      const paneCwd = resolvePath(op.pane?.path, tabPath);
      const newPaneId = await mux.split(
        fromPaneId,
        op.direction,
        paneCwd,
        op.ratio,
        op.pane?.env ?? {}
      );
      paneIds.set(op.resultPane, newPaneId);
    } else if (op.type === 'assign') {
      const paneId = paneIds.get(op.paneIndex);
      if (paneId) {
        paneMap.set(op.paneName, paneId);
      }
    }
  }

  // Label panes with their configured names and surface their descriptions
  for (const [paneName, paneId] of paneMap.entries()) {
    try {
      await mux.renamePane(paneId, paneName);
    } catch (error) {
      if (!isAppendMode) {
        console.log(
          chalk.yellow(`      ⚠️  Failed to label pane ${paneId}: ${error}`)
        );
      }
    }

    if (!isAppendMode) {
      const paneConfig = findPaneInSection(sectionToProcess, paneName);
      if (paneConfig?.description) {
        console.log(
          chalk.gray(`      🏷️  ${paneName}: ${paneConfig.description}`)
        );
      }
    }
  }

  // Post-pass: apply pane zoom and focus. Zooming a pane also focuses it.
  for (const [paneName, paneId] of paneMap.entries()) {
    const paneConfig = findPaneInSection(sectionToProcess, paneName);
    if (!paneConfig) continue;

    if (paneConfig.zoom) {
      await mux.zoomPane(paneId);
      if (!isAppendMode) {
        console.log(chalk.gray(`      🔍 Zoomed pane: ${paneName}`));
      }
    } else if (paneConfig.focus) {
      await mux.focusPane(paneId);
      if (!isAppendMode) {
        console.log(chalk.gray(`      🎯 Focused pane: ${paneName}`));
      }
    }
  }

  // Start each pane's routine when asked. The command is typed into the
  // pane's own shell, so it shows there, stops with ctrl+c and is in its
  // history. Only tabs created by this run reach here, so nothing is typed
  // into a pane that is already busy.
  if (start) {
    for (const [paneName, paneId] of paneMap.entries()) {
      const paneConfig = findPaneInSection(sectionToProcess, paneName);
      const routine = paneConfig?.routine;
      if (!routine) continue;
      // With --only or --profile, the panes left out stay empty shells
      if (startOnly && !startOnly.has(`${tabLabel}/${paneName}`)) continue;
      if (startProfile && !paneConfig?.profiles?.includes(startProfile)) {
        continue;
      }

      await mux.type(paneId, `run routine ${routine}`);
      console.log(chalk.gray(`      ▶️  ${paneName}: run routine ${routine}`));
    }
  }

  // Focus the tab itself when requested
  if (tab.focus) {
    await mux.focusTab(workspaceId, tabId);
    if (!isAppendMode) {
      console.log(chalk.gray(`      🎯 Focused tab: ${tabLabel}`));
    }
  }
}

/**
 * Initialize the tabs a single meta.json contributes to a workspace.
 * Reuses the workspace when one with the same label already exists, and
 * skips tabs whose label already exists (idempotent by default).
 */
async function initHerdrWorkspace(
  workspaceName: string,
  reset: boolean,
  currentPath: string,
  isAppendMode: boolean = false,
  start: boolean = false
): Promise<void> {
  $.verbose = false;

  // Read meta.json from directory
  const metaConfig = await verifyIfMetaJsonExists(currentPath);

  if (!metaConfig) {
    console.error(chalk.red(`❌ No meta.json found in ${currentPath}`));
    return;
  }

  const mux = backend();
  const herdrConfig: HerdrConfig = { workspaces: workspacesOf(metaConfig) };

  if (herdrConfig.workspaces.length === 0) {
    console.log(
      chalk.yellow(`⚠️  No workspace configuration found in ${metaConfig.name}`)
    );
    return;
  }

  const filteredWorkspaces = herdrConfig.workspaces.filter(
    (workspace: HerdrWorkspace) => workspace.label === workspaceName
  );

  if (filteredWorkspaces.length === 0) {
    console.log(
      chalk.yellow(
        `⚠️  Workspace '${workspaceName}' not defined in ${metaConfig.name}`
      )
    );
    return;
  }

  if (!isAppendMode) {
    console.log(
      chalk.green(
        `🚀 Initializing ${mux.name} workspace '${workspaceName}' for ${metaConfig.name}...`
      )
    );
  }

  await backend().ensureServer();

  // Handle reset (only once, in the non-append entry path; initAllHerdrWorkspaces
  // handles reset itself before looping)
  if (reset && !isAppendMode) {
    await closeWorkspacesByLabel(workspaceName, true);
  }

  for (const workspaceConfig of filteredWorkspaces) {
    const basePath = resolvePath(workspaceConfig.cwd, currentPath);

    // Reuse the existing workspace if one with this label is already open
    const existing = await findWorkspacesByLabel(workspaceName);
    let workspaceId: string;
    let autoTabId: string | null = null;

    if (existing.length > 0) {
      workspaceId = existing[0].id;
      if (!isAppendMode) {
        console.log(
          chalk.gray(`  🗂️  Reusing workspace: ${workspaceName} (${workspaceId})`)
        );
      }
    } else {
      if (!isAppendMode) {
        console.log(
          chalk.gray(`  🗂️  Creating workspace: ${workspaceName} (${basePath})`)
        );
      }

      const created = await mux.createWorkspace(
        workspaceName,
        basePath,
        workspaceConfig.env ?? {}
      );
      workspaceId = created.id;
      autoTabId = created.autoTab;
    }

    // Its colour mark in herdr's sidebar, unless colours are switched off
    if (
      mux.name === 'herdr' &&
      workspaceConfig.color &&
      COLORS.includes(workspaceConfig.color) &&
      readSettings().colors !== false
    ) {
      await reportColor(workspaceId, workspaceConfig.color);
    }

    // Existing tab labels, to skip tabs that are already present
    const existingTabLabels = new Set(await mux.tabLabels(workspaceId));

    let createdTabs = 0;
    for (const tab of workspaceConfig.tabs ?? []) {
      // Prefix tab labels with the app name.
      // A tab opts out with "prefix": false when its label already says which
      // app it belongs to.
      const tabLabel =
        tab.prefix === false ? tab.label : `${metaConfig.name}-${tab.label}`;

      if (existingTabLabels.has(tabLabel)) {
        console.log(chalk.gray(`    ⏭️  Tab '${tabLabel}' already exists`));
        continue;
      }

      await createTab(
        workspaceId,
        tabLabel,
        tab,
        basePath,
        isAppendMode,
        start
      );
      createdTabs++;
    }

    // A freshly created workspace comes with an automatic first tab; close it
    // once the configured tabs exist so only defined tabs remain
    if (autoTabId && createdTabs > 0) {
      await mux.closeTab(workspaceId, autoTabId);
    }

    // Focus the workspace when requested (init never steals focus otherwise)
    if (workspaceConfig.focus && isFocusAllowed) {
      isFocusedOnPurpose = true;
      await mux.focusWorkspace(workspaceId);
      if (!isAppendMode) {
        console.log(chalk.gray(`  🎯 Focused workspace: ${workspaceName}`));
      }
    }
  }

  if (!isAppendMode) {
    console.log(
      chalk.green(`✅ Workspace '${workspaceName}' initialized successfully!`)
    );
    console.log(chalk.cyan(`   To attach: run ${backend().name} attach`));
  }
}

/**
 * Initialize a workspace from all meta.json files in the project that
 * contribute tabs to it
 */
async function initAllHerdrWorkspaces(
  workspaceName: string,
  reset: boolean,
  start: boolean = false
): Promise<void> {
  $.verbose = false;

  // Find project root
  const SRC = await getSrc();

  console.log(
    chalk.green(`🔍 Discovering all workspace configurations in ${SRC}...`)
  );

  // Discover all directories
  const directories = await recursiveDirectoriesDiscovery(SRC);

  // Add the SRC directory itself since recursiveDirectoriesDiscovery doesn't
  // include it but there's always a meta.json file in the SRC folder
  directories.unshift(SRC);

  const herdrConfigs: { path: string; meta: any }[] = [];

  // Find all meta.json files with herdr config AND filter for the requested workspace
  for (const directory of directories) {
    const metaConfig = await verifyIfMetaJsonExists(directory);
    const hasRequestedWorkspace = workspacesOf(metaConfig).some(
      (workspace: any) => workspace.label === workspaceName
    );
    if (hasRequestedWorkspace) {
      herdrConfigs.push({ path: directory, meta: metaConfig });
    }
  }

  if (herdrConfigs.length === 0) {
    console.error(
      chalk.yellow(
        `⚠️  No configurations found for workspace '${workspaceName}' in project`
      )
    );
    Deno.exit(1);
  }

  console.log(
    chalk.blue(
      `📦 Found ${herdrConfigs.length} configurations with workspace '${workspaceName}'`
    )
  );

  await backend().ensureServer();

  // Handle reset if requested
  if (reset) {
    await closeWorkspacesByLabel(workspaceName, true);
  }

  // Process each configuration
  for (const config of herdrConfigs) {
    console.log(
      chalk.gray(`📁 Processing: ${config.meta.name} (${config.path})`)
    );
    await initHerdrWorkspace(workspaceName, false, config.path, true, start);
  }

  console.log(
    chalk.green(
      `✅ All configurations processed for workspace '${workspaceName}'!`
    )
  );
  console.log(chalk.cyan(`   To attach: run ${backend().name} attach`));
}

/**
 * Close all workspaces matching a label
 */
async function closeWorkspacesByLabel(
  label: string,
  quiet: boolean = false
): Promise<void> {
  let matches: Awaited<ReturnType<typeof findWorkspacesByLabel>> = [];
  try {
    matches = await findWorkspacesByLabel(label);
  } catch {
    if (!quiet) {
      console.log(chalk.yellow(`⚠️  ${backend().name} server is not running`));
    }
    return;
  }

  if (matches.length === 0) {
    if (!quiet) {
      console.log(chalk.yellow(`⚠️  Workspace '${label}' not found`));
    }
    return;
  }

  for (const workspace of matches) {
    await backend().closeWorkspace(workspace.id);
    if (!quiet) {
      console.log(
        chalk.green(
          `✅ Workspace '${label}' (${workspace.id}) closed`
        )
      );
    }
  }
}

////////////////////////////////////////////////////////////////////////////////
// MAIN ENTRY POINT
////////////////////////////////////////////////////////////////////////////////

/**
 * Register the workspace commands three times: `run herdr …` and `run rex …`
 * each name their multiplexer, `run workspace …` uses the one this terminal
 * runs in
 */
export default async function herdr(program: any): Promise<void> {
  register(
    program.command('workspace').alias('ws'),
    null,
    "the project workspace, in the multiplexer this terminal runs in (herdr or Rex)"
  );
  register(program.command('herdr'), 'herdr', 'herdr workspace management commands');
  register(program.command('rex'), 'rex', 'Rex workspace (session) management commands');
}

function register(group: any, mux: Mux | null, description: string): void {
  const name = mux ?? 'the current multiplexer';
  group.description(description);
  // A group that names its multiplexer uses it whatever the terminal is
  group.hook('preAction', () => setMux(mux));

  ////////////////////////////////////////////////////////////////////////////
  // INIT COMMAND
  ////////////////////////////////////////////////////////////////////////////

  group
    .command('init')
    .description(`initialize a workspace in ${name} from meta.json configurations`)
    .argument('<workspace>', 'workspace label to create/append to')
    .option('--all', 'process all workspace configurations found in the project')
    .option('--reset', 'close and rebuild the workspace if it exists')
    .option('--start', 'run each new pane\'s routine once it is built')
    .option(
      '--only <panes>',
      'with --start: run the routine of these panes only, as tab/pane, comma-separated'
    )
    .option(
      '--profile <name>',
      'with --start: run only the routines of the panes in this profile'
    )
    .option('--no-focus', 'stay on the current workspace whatever the config says')
    .action(
      async (
        workspaceName: string,
        options: {
          all?: boolean;
          reset?: boolean;
          start?: boolean;
          only?: string;
          profile?: string;
          focus?: boolean;
        }
      ) => {
        try {
          const { all, reset, start } = options;
          startProfile = options.profile ?? null;
          startOnly = options.only
            ? new Set(options.only.split(',').map((pane) => pane.trim()))
            : null;

          // Focusing a pane or a tab of the new workspace makes herdr switch
          // to that workspace. That is a side effect, not a request: note
          // where the person is, and bring them back afterwards. Rex never
          // moves the app, so it has nothing to bring back.
          isFocusAllowed = options.focus !== false;
          isFocusedOnPurpose = false;
          const focusedBefore = await backend().focusedId();

          if (all) {
            await initAllHerdrWorkspaces(
              workspaceName,
              reset ?? false,
              start ?? false
            );
          } else {
            await initHerdrWorkspace(
              workspaceName,
              reset ?? false,
              Deno.cwd(),
              false,
              start ?? false
            );
          }

          if (focusedBefore && !isFocusedOnPurpose) {
            const focusedAfter = await backend().focusedId();
            if (focusedAfter !== focusedBefore) {
              await backend().focusWorkspace(focusedBefore);
            }
          }
        } catch (error) {
          console.error(
            chalk.red(`❌ Error initializing ${currentMux()} workspace:`),
            error
          );
          Deno.exit(1);
        }
      }
    );

  ////////////////////////////////////////////////////////////////////////////
  // ATTACH COMMAND
  ////////////////////////////////////////////////////////////////////////////

  group
    .command('attach')
    .description(`show ${name} (optionally focusing a workspace)`)
    .argument('[workspace]', 'workspace label to focus')
    .action(async (workspaceName?: string) => {
      try {
        $.verbose = false;

        if (workspaceName) {
          try {
            const matches = await findWorkspacesByLabel(workspaceName);
            if (matches.length > 0) {
              await backend().focusWorkspace(matches[0].id);
            } else if (currentMux() === 'rex') {
              console.log(chalk.yellow(`⚠️  Workspace '${workspaceName}' not found`));
            }
          } catch (error) {
            // herdr: server not running yet; plain attach below will start it
            if (currentMux() === 'rex') throw error;
          }
        }

        // Rex is the terminal itself: there is nothing to attach to
        if (currentMux() === 'rex') {
          if (!workspaceName) {
            console.log(
              chalk.cyan('Rex is the terminal: name a workspace to switch to it')
            );
          }
          return;
        }

        const attach = new Deno.Command('herdr', {
          stdin: 'inherit',
          stdout: 'inherit',
          stderr: 'inherit',
        }).spawn();
        await attach.status;
      } catch (error) {
        console.error(chalk.red(`❌ Error attaching to ${currentMux()}:`, error));
        Deno.exit(1);
      }
    });

  ////////////////////////////////////////////////////////////////////////////
  // TERMINATE COMMAND
  ////////////////////////////////////////////////////////////////////////////

  group
    .command('terminate')
    .description('close a workspace')
    .argument('<workspace>', 'workspace label to close')
    .action(async (workspaceName: string) => {
      try {
        $.verbose = false;
        await closeWorkspacesByLabel(workspaceName);
      } catch (error) {
        console.error(
          chalk.red(
            `❌ Error terminating ${currentMux()} workspace '${workspaceName}':`,
            error
          )
        );
        Deno.exit(1);
      }
    });

  ////////////////////////////////////////////////////////////////////////////
  // COLORS COMMAND
  ////////////////////////////////////////////////////////////////////////////

  group
    .command('colors')
    .description("show or hide each project's colour in herdr's sidebar")
    .argument('[state]', 'on, off or toggle (default: toggle)')
    .action(async (state?: string) => {
      try {
        $.verbose = false;
        // Rex's sidebar has no mark a command can set
        if (currentMux() === 'rex') {
          console.log(chalk.yellow('Rex shows no project colours: herdr only'));
          return;
        }
        const wasOn = readSettings().colors !== false;
        const isOn = state === 'on' ? true : state === 'off' ? false : !wasOn;
        saveSettings({ colors: isOn });
        const count = await applyColors(isOn);
        console.log(
          isOn
            ? chalk.green(`✅ Colours on: ${count} open workspace(s) marked`)
            : chalk.green('✅ Colours off')
        );
      } catch (error) {
        console.error(chalk.red('❌ Error setting workspace colours:', error));
        Deno.exit(1);
      }
    });

  ////////////////////////////////////////////////////////////////////////////
  // LIST COMMAND
  ////////////////////////////////////////////////////////////////////////////

  group
    .command('list')
    .description('list open workspaces')
    .action(async () => {
      try {
        $.verbose = false;
        const workspaces = await backend().list();

        if (workspaces.length === 0) {
          console.log(chalk.yellow(`No ${currentMux()} workspaces open`));
          return;
        }

        for (const workspace of workspaces) {
          console.log(
            `${workspace.id}  ${workspace.label}  (${workspace.tabCount} tabs, ${workspace.paneCount} panes)`
          );
        }
      } catch {
        console.log(chalk.yellow(`${currentMux()} server is not running`));
      }
    });
}

////////////////////////////////////////////////////////////////////////////////
// EXPORT COMMAND FUNCTION
////////////////////////////////////////////////////////////////////////////////

export { herdr as commandHerdr };

////////////////////////////////////////////////////////////////////////////////
// THE END
////////////////////////////////////////////////////////////////////////////////
