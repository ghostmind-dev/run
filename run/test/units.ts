import { assertEquals } from 'jsr:@std/assert';
import { join } from 'node:path';
import { devPaneOf, discoverProjects } from '../lib/projects.tsx';
import { planStart, profilesOf } from '../lib/start.ts';
import { devApps, troubleIn } from '../lib/dev.ts';
import { parseStatus, pendingOf, planSync } from '../lib/sync.ts';
import { currentMux, setMux, workspacesOf } from '../lib/mux.ts';

async function writeMeta(folder: string, meta: Record<string, unknown>) {
  await Deno.mkdir(folder, { recursive: true });
  await Deno.writeTextFile(join(folder, 'meta.json'), JSON.stringify(meta));
}

Deno.test('discoverProjects lists project roots and counts their apps', async () => {
  const root = await Deno.makeTempDir();

  try {
    await writeMeta(join(root, 'studio', 'music'), {
      id: 'a',
      name: 'music',
      type: 'project',
      tags: ['audio'],
      groups: ['band'],
      herdr: { workspaces: [{ label: 'music', tabs: [] }] },
    });
    await writeMeta(join(root, 'studio', 'music', 'ui'), {
      id: 'b',
      name: 'ui',
      type: 'app',
      herdr: {
        workspaces: [
          {
            label: 'music',
            tabs: [
              {
                label: 'ui',
                layout: 'compact',
                compact: {
                  type: 'vertical',
                  panes: [{ name: 'server', routine: 'dev' }, 'shell'],
                },
              },
            ],
          },
        ],
      },
    });
    await writeMeta(join(root, 'labo', 'notes'), {
      id: 'c',
      name: 'notes',
      type: 'project',
    });
    // Neither a project nor below one: never listed
    await writeMeta(join(root, 'labo', 'loose'), { id: 'd', name: 'loose' });
    await writeMeta(join(root, 'labo', 'notes', 'node_modules', 'dep'), {
      id: 'e',
      name: 'dep',
      type: 'project',
    });

    const projects = await discoverProjects(root);

    assertEquals(
      projects.map(({ name, folder, label, apps, tags, groups, routines, tabs }) => ({
        name,
        folder,
        label,
        apps,
        tags,
        groups,
        routines,
        tabs: tabs.map(({ tab }) => tab),
      })),
      [
        {
          name: 'notes',
          folder: 'labo',
          label: null,
          apps: [],
          tags: [],
          groups: [],
          routines: [],
          tabs: [],
        },
        {
          name: 'music',
          folder: 'studio',
          label: 'music',
          apps: ['ui'],
          tags: ['audio'],
          groups: ['band'],
          routines: [
            {
              tab: 'ui-ui',
              pane: 'server',
              routine: 'dev',
              profiles: [],
              path: join(root, 'studio', 'music', 'ui'),
            },
          ],
          tabs: ['ui-ui'],
        },
      ]
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('planStart leaves a busy pane alone and starts the idle ones of the profile', () => {
  const routine = (pane: string, profiles: string[]) => ({
    tab: 'app-dev',
    pane,
    routine: 'dev',
    profiles,
    path: '/p/app',
  });
  const pane = (name: string, isIdle: boolean) => ({
    paneId: name,
    tab: 'app-dev',
    name,
    cwd: '/p/app',
    routine: null,
    source: null,
    isIdle,
    isAgent: false,
    running: isIdle ? '' : 'deno task dev',
  });
  const routines = [
    routine('db', ['mcp', 'ios']),
    routine('mcp', ['mcp']),
    routine('ios', ['ios']),
    routine('console', ['ios']),
  ];
  const panes = [pane('db', false), pane('mcp', false), pane('ios', true)];

  const plan = planStart(routines, panes, 'ios');
  assertEquals(plan.start.map(({ routine }) => routine.pane), ['ios']);
  assertEquals(plan.busy.map(({ routine }) => routine.pane), ['db']);
  assertEquals(plan.missing.map(({ pane }) => pane), ['console']);

  assertEquals(planStart(routines, panes, null).busy.length, 2);
  assertEquals(profilesOf(routines), ['mcp', 'ios']);
});

Deno.test('a meta.json with one of herdr and rex is used for both', () => {
  const herdr = [{ label: 'a', tabs: [] }];
  const rex = [{ label: 'b', tabs: [] }];

  assertEquals(workspacesOf({ herdr: { workspaces: herdr } }, 'rex'), herdr);
  assertEquals(workspacesOf({ rex: { workspaces: rex } }, 'herdr'), rex);
  assertEquals(
    workspacesOf({ herdr: { workspaces: herdr }, rex: { workspaces: rex } }, 'rex'),
    rex
  );
  assertEquals(workspacesOf({}, 'rex'), []);
});

Deno.test('the multiplexer is the one named, else the one the terminal runs in', () => {
  const saved = ['RUN_MUX', 'HERDR_ENV', 'REX_BLOCK', 'TERM_PROGRAM'].map(
    (name) => [name, Deno.env.get(name)] as const
  );
  const set = (values: Record<string, string>) => {
    for (const [name] of saved) Deno.env.delete(name);
    for (const [name, value] of Object.entries(values)) Deno.env.set(name, value);
  };

  try {
    set({});
    assertEquals(currentMux(), 'herdr');
    set({ REX_BLOCK: 'block:1' });
    assertEquals(currentMux(), 'rex');
    // herdr running inside a Rex terminal is the one on screen
    set({ REX_BLOCK: 'block:1', HERDR_ENV: '1' });
    assertEquals(currentMux(), 'herdr');
    set({ HERDR_ENV: '1', RUN_MUX: 'rex' });
    assertEquals(currentMux(), 'rex');
    setMux('herdr');
    assertEquals(currentMux(), 'herdr');
  } finally {
    setMux(null);
    set({});
    for (const [name, value] of saved) if (value !== undefined) Deno.env.set(name, value);
  }
});

Deno.test('sync pulls only a clean, closed project that is behind', () => {
  const behind = parseStatus(
    '# branch.oid abc\n# branch.head dev\n# branch.upstream origin/dev\n# branch.ab +0 -2'
  );
  assertEquals(behind, { branch: 'dev', hasUpstream: true, ahead: 0, behind: 2, files: 0 });
  assertEquals(planSync(behind, false), 'pull');
  assertEquals(planSync(behind, true), 'open');
  assertEquals(planSync({ ...behind, files: 1 }, false), 'dirty');
  assertEquals(planSync({ ...behind, ahead: 1 }, false), 'diverged');
  assertEquals(planSync({ ...behind, behind: 0, files: 3 }, true), 'ok');
  assertEquals(planSync({ ...behind, hasUpstream: false }, false), 'no-upstream');
});

Deno.test('sync --done lists what is not on the remote', () => {
  const state = parseStatus(
    '# branch.head topic\n1 .M N... 100644 100644 100644 a b file.ts\n? new.ts'
  );
  assertEquals(pendingOf(state), [
    '2 uncommitted files',
    'branch topic has no upstream',
  ]);
  assertEquals(
    pendingOf({ branch: 'dev', hasUpstream: true, ahead: 1, behind: 4, files: 0 }),
    ['1 commit not pushed']
  );
  assertEquals(
    pendingOf({ branch: 'dev', hasUpstream: true, ahead: 0, behind: 4, files: 0 }),
    []
  );
});

Deno.test('dev apps are the panes naming dev or dev_keep, database first', () => {
  const pane = (tab: string, name: string, routine: string, profiles: string[] = []) => ({
    tab,
    pane: name,
    routine,
    profiles,
    path: `/p/${tab}`,
  });
  const routines = [
    pane('chrome', 'chrome-extension', 'extension_start', ['extension']),
    pane('chrome', 'chrome-server', 'dev_keep', ['extension']),
    pane('db', 'db-server', 'dev_keep', ['web']),
    pane('db', 'db-console', 'console', ['web']),
    pane('ui', 'ui-server', 'dev', ['web']),
  ];
  assertEquals(devApps(routines).map((app) => app.name), ['db', 'chrome', 'ui']);
  assertEquals(devApps(routines, { profile: 'web' }).map((app) => app.name), ['db', 'ui']);
  assertEquals(devApps(routines, { only: ['ui-server'] }).map((app) => app.name), ['ui']);
  assertEquals(troubleIn('Watching for changes...\nbuild failed: exit 1\nwaiting'), 'build failed: exit 1');
  assertEquals(troubleIn('Deployments stabilized\nWatching for changes...'), null);
});

Deno.test('a dev routine is found in its named pane, or alone in its tab', () => {
  const routine = { tab: 'db', pane: 'db-server' };
  const built = [
    { tab: 'db', name: 'db-server' },
    { tab: 'db', name: 'db-console' },
    { tab: 'ui', name: 'ui-server' },
  ];
  assertEquals(devPaneOf(routine, built), built[0]);
  // A workspace of run 0.21.0: one unnamed pane per tab
  const legacy = [{ tab: 'db', name: '' }, { tab: 'ui', name: '' }];
  assertEquals(devPaneOf(routine, legacy), legacy[0]);
  assertEquals(devPaneOf(routine, [{ tab: 'db', name: 'a' }, { tab: 'db', name: 'b' }]), null);
  assertEquals(devPaneOf(routine, []), null);
});
