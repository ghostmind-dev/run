import { assertEquals } from 'jsr:@std/assert';
import { join } from 'node:path';
import { discoverProjects } from '../lib/projects.tsx';
import { planStart, profilesOf } from '../lib/start.ts';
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
    assertEquals(currentMux(), 'rex');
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
