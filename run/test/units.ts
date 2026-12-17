import { assertEquals } from 'jsr:@std/assert';
import { join } from 'node:path';
import { devPaneOf, discoverProjects, processesOf } from '../lib/projects.tsx';
import { planStart, profilesOf } from '../lib/panes.ts';
import { selectProcesses, troubleIn } from '../lib/process.ts';
import { parseStatus, pendingOf, planSync } from '../lib/sync.ts';
import { workspacesOf } from '../lib/mux.ts';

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
      rex: { workspaces: [{ label: 'music', tabs: [] }] },
    });
    await writeMeta(join(root, 'studio', 'music', 'ui'), {
      id: 'b',
      name: 'ui',
      type: 'app',
      rex: {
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

Deno.test('a workspace is read from the rex key of a meta.json', () => {
  const rex = [{ label: 'b', tabs: [] }];

  assertEquals(workspacesOf({ rex: { workspaces: rex } }), rex);
  assertEquals(workspacesOf({ other: { workspaces: rex } }), []);
  assertEquals(workspacesOf({}), []);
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

Deno.test('processes come from the processes blocks only', () => {
  const project = { path: '/p', routines: [] as any[] };
  const metas = [
    { path: '/p', meta: { name: 'p', type: 'project' } },
    { path: '/p/ui', meta: { name: 'ui', processes: { dev: { routine: 'dev_keep', profiles: ['web'] } } } },
    { path: '/p/db', meta: { name: 'db', processes: { server: { command: 'bash scripts/dev.sh', profiles: ['web'] } } } },
    {
      path: '/p/native',
      meta: {
        name: 'native',
        processes: { server: { routine: 'dev_keep' }, device: { routine: 'mobile_local_device', auto: false } },
      },
    },
  ];
  const found = processesOf(metas, project);
  assertEquals(found.map((entry) => entry.name), ['db', 'ui', 'native-server', 'native-device']);
  assertEquals([found[0].command, found[0].routine], ['bash scripts/dev.sh', null]);
  assertEquals([found[1].command, found[1].routine], [null, 'dev_keep']);
  assertEquals(selectProcesses(found).map((entry) => entry.name), ['db', 'ui', 'native-server']);
  assertEquals(selectProcesses(found, { profile: 'web' }).map((entry) => entry.name), ['db', 'ui']);
  assertEquals(selectProcesses(found, { only: ['native-device'] }).map((entry) => entry.name), ['native-device']);

  // No processes block anywhere: no process, the project runs in its panes
  assertEquals(processesOf([{ path: '/p', meta: {} }], project), []);

  assertEquals(troubleIn(['Watching for changes...', 'build failed: exit 1', 'waiting']), 'build failed: exit 1');
  assertEquals(troubleIn(['Deployments stabilized', 'Watching for changes...']), null);
  // A probe failing while a pod starts, and an error the watcher got over
  assertEquals(troubleIn(['- pod/x: Readiness probe failed: Get "http://1.2.3.4/health"', 'Waiting']), null);
  assertEquals(troubleIn(['build failed: exit 1', 'Deployments stabilized in 10 seconds']), null);
  // The word, in a line that says there is none
  assertEquals(troubleIn(['LOG state {"app": {"error": null, "isLoading": false}}', '0 error(s), and 14 warning(s)']), null);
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

Deno.test('pulseOf draws silence as dots and more output as taller marks', async () => {
  const { pulseOf } = await import('../lib/panel.tsx');
  assertEquals(pulseOf([0, 0, 0]), '···');
  const drawn = pulseOf([1, 80, 5000, 9_000_000]);
  assertEquals(drawn.length, 4);
  assertEquals(drawn[0], '▁');
  assertEquals(drawn[3], '█');
  assertEquals([...drawn].every((mark, at) => at === 0 || mark >= drawn[at - 1]), true);
});

Deno.test('a process reads its checks, its restart rule and what it comes after', () => {
  const found = processesOf(
    [
      {
        path: '/p/api',
        meta: {
          name: 'api',
          processes: {
            server: {
              routine: 'dev',
              health: [{ http: 'http://localhost:3000/health' }, { port: 3000 }, { nonsense: 1 }],
              restart: 'always',
              after: ['console', 'db-server'],
            },
            console: { command: 'sh console.sh', health: { command: 'sh check.sh' }, restart: 'sometimes' },
          },
        },
      },
    ],
    { path: '/p', routines: [] }
  );
  assertEquals(found[0].health, [{ http: 'http://localhost:3000/health' }, { port: 3000 }]);
  assertEquals(found[0].restart, 'always');
  // A key of the same file becomes that process's full name; another name is kept
  assertEquals(found[0].after, ['api-console', 'db-server']);
  assertEquals(found[1].health, [{ command: 'sh check.sh' }]);
  assertEquals(found[1].restart, undefined);
});
