/**
 * @fileoverview Workspace management module for @ghostmind/run
 *
 * This module provides commands for managing predefined workspaces (tabs and
 * panes) for development workflows, in Rex (see mux.ts: a Rex session is a
 * workspace, a window a tab, a block a pane). A project maps to ONE
 * workspace, so the sidebar shows one per project. A meta.json describes it
 * under its `rex` key.
 *
 * A workspace can be fully defined in a single meta.json or spread across
 * multiple meta.json files (each contributing tabs to the same workspace
 * label) and assembled with --all.
 *
 * A pane defines where it sits and carries a description documenting how the
 * team (or an AI agent) should use it. A pane may also name the routine it
 * usually runs: `run workspace init <workspace> --start` types `run routine <name>`
 * into it. Without --start every pane is an empty shell.
 *
 * Example meta.json configuration:
 * {
 *   "rex": {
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

import { registerPaneCommands } from './panes.ts';
import { $ } from 'npm:zx@8.1.0';
import {
  verifyIfMetaJsonExists,
  recursiveDirectoriesDiscovery,
  getSrc,
} from '../utils/divers.ts';
import chalk from 'npm:chalk@5.3.0';
import { backend, workspacesOf } from './mux.ts';

////////////////////////////////////////////////////////////////////////////////
// INTERFACES
////////////////////////////////////////////////////////////////////////////////

interface LayoutPane {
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

interface LayoutSection {
  split: 'horizontal' | 'vertical';
  size?: string;
  items: (LayoutSection | LayoutPane)[];
}

interface LayoutGrid {
  type: 'single' | 'vertical' | 'horizontal' | 'two-by-two' | 'main-side';
  panes: LayoutPane[];
}

interface LayoutCompact {
  type: 'single' | 'vertical' | 'horizontal' | 'two-by-two' | 'main-side';
  panes: (string | LayoutPane)[];
}

interface LayoutTab {
  label: string;
  /**
   * Prefix the tab label with the app name (the default). Set to false when the label already identifies the app, so a
   * workspace with many apps keeps its tab row readable.
   */
  prefix?: boolean;
  /** An emoji (or one Nerd Font glyph) shown before the label in the tab bar */
  icon?: string;
  layout: 'sections' | 'grid' | 'compact';
  path?: string;
  env?: Record<string, string>;
  focus?: boolean;
  section?: LayoutSection;
  grid?: LayoutGrid;
  compact?: LayoutCompact;
}

interface WorkspaceDefinition {
  label: string;
  cwd?: string;
  env?: Record<string, string>;
  focus?: boolean;
  tabs: LayoutTab[];
}

interface WorkspaceConfig {
  workspaces: WorkspaceDefinition[];
}

////////////////////////////////////////////////////////////////////////////////
// STATE OF ONE INIT
////////////////////////////////////////////////////////////////////////////////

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
const GRID_PANE_COUNTS: Record<LayoutGrid['type'], number> = {
  single: 1,
  vertical: 2,
  horizontal: 2,
  'two-by-two': 4,
  'main-side': 3,
};

// Auto-fill missing panes for a grid configuration
function autoFillGridPanes(grid: LayoutGrid): LayoutPane[] {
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
function gridToSection(grid: LayoutGrid): LayoutSection {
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
function compactToSection(compact: LayoutCompact): LayoutSection {
  const paneEntries = compact.panes;
  const expectedCount = GRID_PANE_COUNTS[compact.type];

  if (paneEntries.length > expectedCount) {
    console.log(
      chalk.yellow(
        `⚠️  Compact '${compact.type}' expects ${expectedCount} panes, but ${paneEntries.length} were defined. Using first ${expectedCount} panes.`
      )
    );
  }

  // Normalize entries to LayoutPane objects, taking only what's needed
  const panes: LayoutPane[] = paneEntries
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
  const grid: LayoutGrid = {
    type: compact.type,
    panes: panes,
  };

  return gridToSection(grid);
}

////////////////////////////////////////////////////////////////////////////////
// SECTION LAYOUT HELPER FUNCTIONS
////////////////////////////////////////////////////////////////////////////////

// Section-based layout helper functions
function isPane(item: LayoutSection | LayoutPane): item is LayoutPane {
  return 'name' in item;
}

function isSection(item: LayoutSection | LayoutPane): item is LayoutSection {
  return 'split' in item;
}

// The pane that will occupy an item's initial split: the item itself if it is
// a pane, otherwise the first leaf pane of the nested section
function firstLeafPane(
  item: LayoutSection | LayoutPane
): LayoutPane | undefined {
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
// Section split semantics: 'horizontal' = top/bottom (direction 'down'),
// 'vertical' = left/right (direction 'right').
// Size semantics: item.size is the percentage the NEW pane should occupy;
// The ratio a split takes is the fraction kept by the ORIGINAL pane, so ratio = 1 - size.
function buildSplitPlan(section: LayoutSection): Array<
  | {
      type: 'split';
      fromPane: number;
      direction: 'right' | 'down';
      ratio?: number;
      resultPane: number;
      pane?: LayoutPane;
    }
  | {
      type: 'assign';
      paneName: string;
      paneIndex: number;
    }
> {
  const plan: Array<any> = [];
  let nextPaneId = 1;

  function processSection(sec: LayoutSection, currentPane: number): number[] {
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
  section: LayoutSection,
  paneName: string
): LayoutPane | null {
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
function sectionForTab(tab: LayoutTab): LayoutSection | null {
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
  tab: LayoutTab,
  basePath: string,
  isAppendMode: boolean,
  start: boolean
): Promise<void> {
  const tabPath = resolvePath(tab.path, basePath);

  if (!isAppendMode) {
    console.log(chalk.gray(`    📁 Creating tab: ${tabLabel}`));
  }

  const mux = backend();
  // Rex has no icon of its own for a tab: the icon goes before the label, and
  // is left out again whenever a label is read back (see rexWindows in mux.ts)
  const created = await mux.createTab(
    workspaceId,
    tab.icon?.trim() ? `${tab.icon.trim()} ${tabLabel}` : tabLabel,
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
async function initWorkspace(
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
  const config: WorkspaceConfig = { workspaces: workspacesOf(metaConfig) };

  if (config.workspaces.length === 0) {
    // The key run used before 0.23.0: say so instead of finding nothing
    const isOld = Array.isArray(metaConfig?.herdr?.workspaces);
    console.log(
      chalk.yellow(
        isOld
          ? `⚠️  ${metaConfig.name}: its workspace is under a "herdr" key, which run no longer reads. Rename the key to "rex".`
          : `⚠️  No workspace configuration found in ${metaConfig.name}`
      )
    );
    return;
  }

  const filteredWorkspaces = config.workspaces.filter(
    (workspace: WorkspaceDefinition) => workspace.label === workspaceName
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
        `🚀 Initializing workspace '${workspaceName}' for ${metaConfig.name}...`
      )
    );
  }

  await backend().ensureServer();

  // Handle reset (only once, in the non-append entry path; initAllWorkspaces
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
    console.log(chalk.cyan(`   To show it: run workspace attach ${workspaceName}`));
  }
}

/**
 * Initialize a workspace from all meta.json files in the project that
 * contribute tabs to it
 */
async function initAllWorkspaces(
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

  const configs: { path: string; meta: any }[] = [];

  // Find all meta.json files with a workspace config AND filter for the requested workspace
  for (const directory of directories) {
    const metaConfig = await verifyIfMetaJsonExists(directory);
    const hasRequestedWorkspace = workspacesOf(metaConfig).some(
      (workspace: any) => workspace.label === workspaceName
    );
    if (hasRequestedWorkspace) {
      configs.push({ path: directory, meta: metaConfig });
    }
  }

  if (configs.length === 0) {
    console.error(
      chalk.yellow(
        `⚠️  No configurations found for workspace '${workspaceName}' in project`
      )
    );
    Deno.exit(1);
  }

  console.log(
    chalk.blue(
      `📦 Found ${configs.length} configurations with workspace '${workspaceName}'`
    )
  );

  await backend().ensureServer();

  // Handle reset if requested
  if (reset) {
    await closeWorkspacesByLabel(workspaceName, true);
  }

  // Process each configuration
  for (const config of configs) {
    console.log(
      chalk.gray(`📁 Processing: ${config.meta.name} (${config.path})`)
    );
    await initWorkspace(workspaceName, false, config.path, true, start);
  }

  console.log(
    chalk.green(
      `✅ All configurations processed for workspace '${workspaceName}'!`
    )
  );
  console.log(chalk.cyan(`   To show it: run workspace attach ${workspaceName}`));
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
      console.log(chalk.yellow('⚠️  Rex server is not running'));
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
 * Register the session commands: `run session …` (a Rex session: a project's
 * tabs and panes), with `run workspace` and `run ws`, their earlier names, and
 * `run rex …` as other names for the same ones
 */
export default async function workspace(program: any): Promise<void> {
  register(
    program.command('session').aliases(['workspace', 'ws']),
    "the project's Rex session: build its tabs and panes, start their routines, show it, close it"
  );
  register(program.command('rex'), 'the same commands as `run session`');
}

function register(group: any, description: string): void {
  group.description(description);

  ////////////////////////////////////////////////////////////////////////////
  // INIT COMMAND
  ////////////////////////////////////////////////////////////////////////////

  group
    .command('init')
    .description('initialize a workspace from meta.json configurations')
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

          // Building a workspace must not move the person to it: note where
          // they are, and bring them back afterwards when something moved
          isFocusAllowed = options.focus !== false;
          isFocusedOnPurpose = false;
          const focusedBefore = await backend().focusedId();

          if (all) {
            await initAllWorkspaces(
              workspaceName,
              reset ?? false,
              start ?? false
            );
          } else {
            await initWorkspace(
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
            chalk.red('❌ Error initializing workspace:'),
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
    .description('show a workspace in the Rex app')
    .argument('[workspace]', 'workspace label to switch to')
    .action(async (workspaceName?: string) => {
      try {
        $.verbose = false;

        // Rex is the terminal itself: there is nothing to attach to
        if (!workspaceName) {
          console.log(
            chalk.cyan('Rex is the terminal: name a workspace to switch to it')
          );
          return;
        }

        const matches = await findWorkspacesByLabel(workspaceName);
        if (matches.length > 0) {
          await backend().focusWorkspace(matches[0].id);
        } else {
          console.log(chalk.yellow(`⚠️  Workspace '${workspaceName}' not found`));
        }
      } catch (error) {
        console.error(chalk.red('❌ Error showing the workspace:', error));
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
            `❌ Error terminating workspace '${workspaceName}':`,
            error
          )
        );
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
          console.log(chalk.yellow('No workspaces open'));
          return;
        }

        for (const workspace of workspaces) {
          console.log(
            `${workspace.id}  ${workspace.label}  (${workspace.tabCount} tabs, ${workspace.paneCount} panes)`
          );
        }
      } catch {
        console.log(chalk.yellow('Rex server is not running'));
      }
    });

  // The routines its panes name: started and reported from here
  registerPaneCommands(group);
}

////////////////////////////////////////////////////////////////////////////////
// EXPORT COMMAND FUNCTION
////////////////////////////////////////////////////////////////////////////////

export { workspace as commandWorkspace };

////////////////////////////////////////////////////////////////////////////////
// THE END
////////////////////////////////////////////////////////////////////////////////
