import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkspace, workspaceTool, browseWorkspace } from './workspace.mjs';

const a = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  b = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
test('join shares one existing history, not a session, and refuses reassignment', async () => {
  const home = await mkdtemp(join(tmpdir(), 'companion-join-'));
  process.env.COMPANION_HOME = home;
  try {
    const { joinWorkspace, linkedWorkspaceId } = await import('./workspace.mjs');
    const c = 'c'.repeat(36),
      d = 'd'.repeat(36);
    const first = await createWorkspace(a, 'Design team');
    const second = await createWorkspace(c, 'Other');
    assert.equal(typeof joinWorkspace, 'function');
    await assert.rejects(joinWorkspace(b, 'Missing'), /not found/i);
    await assert.rejects(linkedWorkspaceId(b));
    await Promise.all([b, d].map((session) => joinWorkspace(session, 'Design team')));
    assert.deepEqual(await joinWorkspace(b, 'Design team'), first);
    assert.deepEqual(await joinWorkspace(a, 'Design team'), first);
    assert.equal(await linkedWorkspaceId(d), first.workspace.id);
    await assert.rejects(joinWorkspace(b, 'Other'), /already linked/);
    await assert.rejects(createWorkspace(b, 'Another'), /already linked/);
    assert.deepEqual((await browseWorkspace()).items, [first.workspace, second.workspace]);
    const { id } = await workspaceTool(a, 'create_workspace_page', {
      kind: 'page',
      title: 'Question',
      summary: 'Try a larger cast',
      markdown: 'Original',
    });
    const { base } = await workspaceTool(b, 'read_workspace', { id });
    await workspaceTool(a, 'update_workspace_page', { id, base, markdown: 'New question' });
    await assert.rejects(
      workspaceTool(b, 'update_workspace_page', { id, base, markdown: 'Overwrite' }),
      /Revision changed/,
    );
    const fresh = await workspaceTool(b, 'read_workspace', { id, view: 'full' });
    assert.equal(fresh.markdown, 'New question');
    await workspaceTool(b, 'update_workspace_page', { id, base: fresh.base, markdown: 'Answer' });
    assert.equal((await workspaceTool(a, 'read_workspace', { id, view: 'full' })).markdown, 'Answer');
    await assert.rejects(workspaceTool(c, 'read_workspace', { id }));
    const outsider = 'e'.repeat(36);
    const attempts = await Promise.allSettled(
      ['Design team', 'Other'].map((name) => joinWorkspace(outsider, name)),
    );
    assert.equal(attempts.filter((r) => r.status === 'fulfilled').length, 1);
  } finally {
    delete process.env.COMPANION_HOME;
    await rm(home, { recursive: true, force: true });
  }
});

test('private workspaces, revisions, tree, pagination and browser projection', async () => {
  const home = await mkdtemp(join(tmpdir(), 'companion-ws-'));
  process.env.COMPANION_HOME = home;
  try {
    const one = (await createWorkspace(a, 'One')).workspace;
    const two = (await createWorkspace(b, 'Two')).workspace;
    await assert.rejects(createWorkspace(a, 'Other'));
    await assert.rejects(createWorkspace('cccccccc-cccc-cccc-cccc-cccccccccccc', 'One'));
    assert.deepEqual((await browseWorkspace({})).items, [one, two]);
    let parent = 'root';
    for (let i = 0; i < 4; i++)
      parent = (
        await workspaceTool(a, 'create_workspace_page', {
          parent,
          kind: 'directory',
          title: `Dir ${i}`,
          summary: 'purpose',
        })
      ).id;
    const id = (
      await workspaceTool(a, 'create_workspace_page', {
        parent,
        kind: 'page',
        title: 'Note',
        summary: 'brief',
        markdown: '# First\nold\n# Second\nend\n',
      })
    ).id;
    await assert.rejects(workspaceTool(b, 'read_workspace', { id }));
    const summary = await workspaceTool(a, 'read_workspace', { id });
    assert.equal(summary.summary, 'brief');
    assert.ok(summary.base);
    assert.equal(summary.markdown, undefined);
    const list = await workspaceTool(a, 'list_workspace', {});
    assert.deepEqual(list.stats, { count: 4, mean: 2.5, stddev: Math.sqrt(1.25), max: 4, overThree: 1 });
    const { returnedCharacters, ...rest } = list;
    assert.equal(returnedCharacters, JSON.stringify(rest).length);
    assert.equal((await browseWorkspace({ workspace: one.id, id })).base, undefined);
    await workspaceTool(a, 'update_workspace_page', { id, base: summary.base, index: 0, markdown: 'new\n' });
    await assert.rejects(
      workspaceTool(a, 'update_workspace_page', { id, base: summary.base, markdown: 'stale' }),
    );
    const current = await workspaceTool(a, 'read_workspace', { id, view: 'full' });
    assert.equal(current.markdown, '# First\nnew\n# Second\nend\n');
    await assert.rejects(
      workspaceTool(a, 'update_workspace_page', { id, base: current.base, index: 0, markdown: '# Escape\n' }),
    );
    const other = (
      await workspaceTool(a, 'create_workspace_page', { kind: 'page', title: 'Other', summary: 'x' })
    ).id;
    await assert.rejects(
      workspaceTool(a, 'update_workspace_page', { id: other, base: current.base, markdown: 'wrong' }),
    );
    const big = '🙂'.repeat(5000);
    const fresh = await workspaceTool(a, 'read_workspace', { id });
    await workspaceTool(a, 'update_workspace_page', { id, base: fresh.base, markdown: big });
    const part = await workspaceTool(a, 'read_workspace', { id, view: 'full' });
    assert.ok(part.markdown.length <= 8000);
    assert.equal(
      part.markdown +
        (
          await workspaceTool(a, 'read_workspace', {
            id,
            view: 'full',
            offset: part.next,
            revision: part.revision,
          })
        ).markdown,
      big,
    );
    await assert.rejects(
      workspaceTool(a, 'read_workspace', { id, view: 'full', offset: part.next }),
      /revision/i,
    );
    await workspaceTool(a, 'update_workspace_page', { id, base: part.base, markdown: 'changed' + big });
    const stale = { id, view: 'full', offset: part.next, revision: part.revision };
    await assert.rejects(workspaceTool(a, 'read_workspace', stale), /revision/i);
    await assert.rejects(browseWorkspace({ workspace: one.id, ...stale }), /revision/i);
    for (let i = 0; i < 21; i++)
      await workspaceTool(b, 'create_workspace_page', { kind: 'page', title: `P${i}`, summary: 's' });
    const first = await browseWorkspace({ workspace: two.id });
    assert.equal(first.items.length, 20);
    assert.equal(first.next, 20);
    assert.equal(
      (await browseWorkspace({ workspace: two.id, offset: first.next, revision: first.revision })).items
        .length,
      1,
    );
    await assert.rejects(browseWorkspace({ workspace: '../../etc' }));
  } finally {
    delete process.env.COMPANION_HOME;
    await rm(home, { recursive: true, force: true });
  }
});

test('duplicate creation is atomic under concurrency', async () => {
  const home = await mkdtemp(join(tmpdir(), 'companion-ws-'));
  process.env.COMPANION_HOME = home;
  try {
    const results = await Promise.allSettled([
      createWorkspace(a, 'A'),
      createWorkspace(a, 'B'),
      createWorkspace(b, 'A'),
    ]);
    const entries = (await browseWorkspace({})).items;
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, entries.length);
    assert.equal(new Set(entries.map((e) => e.name)).size, entries.length);
    assert.ok(entries.length >= 1 && entries.length <= 2);
  } finally {
    delete process.env.COMPANION_HOME;
    await rm(home, { recursive: true, force: true });
  }
});

test('section pagination, boundary safety, and competing writes', async () => {
  const home = await mkdtemp(join(tmpdir(), 'companion-ws-'));
  process.env.COMPANION_HOME = home;
  try {
    const { workspace } = await createWorkspace(a, 'Sections');
    const markdown = Array.from({ length: 23 }, (_, i) => `# Heading ${i}\nBody ${i}\n`).join('');
    const { id } = await workspaceTool(a, 'create_workspace_page', {
      kind: 'page',
      title: 'Document',
      summary: 'Summary',
      markdown,
    });
    const first = await workspaceTool(a, 'read_workspace', { id, view: 'sections' });
    assert.equal(first.sections.length, 20);
    assert.equal(first.next, 20);
    const second = await browseWorkspace({
      workspace: workspace.id,
      id,
      view: 'sections',
      offset: first.next,
      revision: first.revision,
    });
    assert.equal(second.sections.length, 3);
    assert.equal(second.sections[0].index, 20);
    assert.ok(!('base' in second));
    const { returnedCharacters, ...shape } = second;
    assert.equal(returnedCharacters, JSON.stringify(shape).length);
    assert.equal(
      (await workspaceTool(a, 'read_workspace', { id, view: 'section', index: 20 })).markdown,
      'Body 20\n',
    );
    await assert.rejects(workspaceTool(a, 'read_workspace', { id, view: 'section', index: 23 }));
    await assert.rejects(workspaceTool(a, 'read_workspace', { id, offset: -1, view: 'full' }));
    await assert.rejects(workspaceTool(a, 'list_workspace', { workspace: workspace.id }));
    await assert.rejects(
      workspaceTool(a, 'create_workspace_page', { parent: id, kind: 'page', title: 'Bad', summary: 'Bad' }),
    );
    const base = first.base;
    const results = await Promise.allSettled([
      workspaceTool(a, 'update_workspace_page', { id, base, markdown: 'first' }),
      workspaceTool(a, 'update_workspace_page', { id, base, markdown: 'second' }),
    ]);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(results.filter((r) => r.status === 'rejected').length, 1);
    const final = await browseWorkspace({ workspace: workspace.id, id, view: 'full' });
    assert.ok(['first', 'second'].includes(final.markdown));
    const large = await workspaceTool(a, 'create_workspace_page', {
      kind: 'page',
      title: 'Heading',
      summary: 'Short',
      markdown: '# ' + 'x'.repeat(30000),
    });
    const outline = await workspaceTool(a, 'read_workspace', { id: large.id, view: 'sections' });
    assert.ok(outline.sections[0].name.length <= 240);
    assert.equal(outline.sections[0].truncated, true);
    const missing = await workspaceTool(a, 'list_workspace', {});
    assert.deepEqual(missing.stats, { count: 0, mean: null, stddev: null, max: null, overThree: 0 });
  } finally {
    delete process.env.COMPANION_HOME;
    await rm(home, { recursive: true, force: true });
  }
});
