// Saved workspaces are separate bare Git repositories; callers never supply paths.
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sections } from './page-tools.mjs';

export class WorkspaceError extends Error {}
const REF = 'refs/heads/workspace',
  ZERO = '0'.repeat(40);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const rootPath = () => join(process.env.COMPANION_HOME || join(homedir(), '.pi', 'companion'), 'workspaces');
const hash = (s) => createHash('sha256').update(s).digest('hex');
const env = {
  PATH: process.env.PATH,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Pi Companion',
  GIT_AUTHOR_EMAIL: 'local@localhost',
  GIT_COMMITTER_NAME: 'Pi Companion',
  GIT_COMMITTER_EMAIL: 'local@localhost',
};
function git(dir, args, input = '') {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      ['--git-dir', dir, '-c', 'core.hooksPath=/dev/null', ...args],
      { env, timeout: 10000, maxBuffer: 64 * 1024 * 1024 },
      (err, out) => (err ? reject(new WorkspaceError('Workspace storage operation failed')) : resolve(out)),
    );
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
async function initialize(dir) {
  await mkdir(rootPath(), { recursive: true, mode: 0o700 });
  try {
    await stat(join(dir, 'HEAD'));
    return;
  } catch (e) {
    if (e.code !== 'ENOENT') throw new WorkspaceError('Workspace storage unavailable');
  }
  const temp = join(rootPath(), `.init-${randomUUID()}`);
  try {
    await mkdir(temp, { mode: 0o700 });
    await git(temp, ['init', '--bare', '--quiet', '--object-format=sha1', '--initial-branch=workspace']);
    try {
      await rename(temp, dir);
    } catch (e) {
      if (!['EEXIST', 'ENOTEMPTY'].includes(e.code)) throw e;
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
async function snapshot(dir, empty) {
  try {
    await stat(join(dir, 'HEAD'));
  } catch (e) {
    if (e.code === 'ENOENT') return { revision: '', data: empty };
    throw new WorkspaceError('Workspace storage unavailable');
  }
  const ref = (await git(dir, ['for-each-ref', '--format=%(objectname)', REF])).trim();
  if (!ref) return { revision: '', data: empty };
  return { revision: ref, data: JSON.parse(await git(dir, ['show', `${ref}:state.json`])) };
}
async function commit(dir, revision, data) {
  // Never advance the ref to a snapshot larger than the Git read buffer.
  const serialized = JSON.stringify(data);
  if (Buffer.byteLength(serialized) > 64 * 1024 * 1024)
    throw new WorkspaceError('Workspace snapshot exceeds 64 MiB');
  const blob = (await git(dir, ['hash-object', '-w', '--stdin'], serialized)).trim();
  const tree = (await git(dir, ['mktree'], `100644 blob ${blob}\tstate.json\n`)).trim();
  const next = (
    await git(dir, ['commit-tree', tree, ...(revision ? ['-p', revision] : []), '-m', 'Update workspace'])
  ).trim();
  try {
    await git(dir, ['update-ref', REF, next, revision || ZERO]);
    return true;
  } catch {
    // Distinguish an actual CAS loss from an I/O or Git failure; never spin on errors.
    const current = (await git(dir, ['for-each-ref', '--format=%(objectname)', REF])).trim();
    if (current !== revision) return false;
    throw new WorkspaceError('Workspace storage operation failed');
  }
}
const registry = () => join(rootPath(), 'registry.git');
const workspaceDir = (id) => {
  if (!uuid.test(id)) throw new WorkspaceError('Workspace not found');
  return join(rootPath(), `${id}.git`);
};
function sessionKey(session) {
  if (typeof session !== 'string' || !/^[a-f0-9-]{16,64}$/i.test(session))
    throw new WorkspaceError('Invalid session');
  return hash(session.toLowerCase());
}
function label(value, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value))
    throw new WorkspaceError(`Expected nonempty single-line text up to ${max} characters`);
  return value.trim();
}
function argsOnly(args, keys) {
  if (
    !args ||
    typeof args !== 'object' ||
    Array.isArray(args) ||
    Object.keys(args).some((k) => !keys.includes(k))
  )
    throw new WorkspaceError('Invalid workspace arguments');
}
function number(value, fallback = 0) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 0) throw new WorkspaceError('Invalid offset or index');
  return value;
}
function node(data, id) {
  if (typeof id !== 'string' || (id !== 'root' && !uuid.test(id))) throw new WorkspaceError('Node not found');
  const value = data.nodes[id];
  if (!value) throw new WorkspaceError('Node not found');
  return value;
}
const counted = (result) => ({ ...result, returnedCharacters: JSON.stringify(result).length });
const item = (data, n) => ({
  id: n.id,
  kind: n.kind,
  title: n.title,
  summary: n.summary,
  characters: n.markdown.length,
  children: Object.values(data.nodes).filter((v) => v.parent === n.id).length,
});
function stats(data) {
  const dirs = Object.values(data.nodes).filter((n) => n.kind === 'directory' && n.id !== 'root');
  if (!dirs.length) return { count: 0, mean: null, stddev: null, max: null, overThree: 0 };
  // Nodes are inserted after their parent. Avoid recursion even on a deep branch.
  const levels = new Map([['root', 0]]);
  const depths = dirs.map((n) => {
    const depth = levels.get(n.parent) + 1;
    levels.set(n.id, depth);
    return depth;
  });
  const mean = depths.reduce((a, b) => a + b, 0) / depths.length;
  return {
    count: depths.length,
    mean,
    stddev: Math.sqrt(depths.reduce((a, b) => a + (b - mean) ** 2, 0) / depths.length),
    max: depths.reduce((a, b) => Math.max(a, b), 0),
    overThree: depths.filter((d) => d > 3).length,
  };
}
function checkRevision(args, revision) {
  if ((number(args.offset) > 0 || args.revision !== undefined) && args.revision !== revision)
    throw new WorkspaceError('Current revision required; restart the read');
}
function list(workspace, data, args, revision) {
  checkRevision(args, revision);
  const parent = args.parent ?? 'root',
    offset = number(args.offset);
  const n = node(data, parent);
  if (n.kind !== 'directory') throw new WorkspaceError('Parent must be a directory');
  const children = Object.values(data.nodes).filter((v) => v.parent === parent);
  return counted({
    workspace,
    revision,
    parent,
    items: children.slice(offset, offset + 20).map((n) => item(data, n)),
    ...(offset + 20 < children.length ? { next: offset + 20 } : {}),
    stats: stats(data),
  });
}
function chunk(text, offset) {
  if (
    offset > text.length ||
    (offset > 0 &&
      offset < text.length &&
      /[\uD800-\uDBFF]/.test(text[offset - 1]) &&
      /[\uDC00-\uDFFF]/.test(text[offset]))
  )
    throw new WorkspaceError('Invalid offset');
  let end = Math.min(offset + 8000, text.length);
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1]) && /[\uDC00-\uDFFF]/.test(text[end])) end--;
  return { markdown: text.slice(offset, end), ...(end < text.length ? { next: end } : {}) };
}
function readNode(workspace, data, revision, args, browser) {
  const n = node(data, args.id),
    view = args.view ?? 'summary';
  if (!['summary', 'full', 'sections', 'section'].includes(view)) throw new WorkspaceError('Invalid view');
  checkRevision(args, revision);
  let result = {
    workspace,
    revision,
    ...item(data, n),
    ...(!browser ? { base: hash(`${workspace.id}:${n.id}:${revision}`) } : {}),
  };
  if (view === 'full') result = { ...result, ...chunk(n.markdown, number(args.offset)) };
  if (view === 'sections') {
    const all = sections(n.markdown),
      offset = number(args.offset);
    result.sections = all.slice(offset, offset + 20).map(({ index, name, level }) => ({
      index,
      level,
      ...(name.length <= 240
        ? { name }
        : { name: name.slice(0, 239).replace(/[\uD800-\uDBFF]$/, '') + '…', truncated: true }),
    }));
    if (offset + 20 < all.length) result.next = offset + 20;
  }
  if (view === 'section') {
    if (args.index === undefined) throw new WorkspaceError('Section index required');
    const selected = sections(n.markdown)[number(args.index)];
    if (!selected) throw new WorkspaceError('Section not found');
    result = { ...result, ...chunk(n.markdown.slice(selected.body, selected.end), number(args.offset)) };
  }
  return counted(result);
}
function replaceSection(text, index, replacement) {
  const selected = sections(text)[number(index)];
  if (!selected) throw new WorkspaceError('Section not found');
  const newline = text.match(/\r\n|\r|\n/)?.[0] ?? '\n';
  const needsNewline = selected.body === text.length && !/[\r\n]$/.test(text);
  let body = replacement;
  if (body && needsNewline && !/^[\r\n]/.test(body)) body = newline + body;
  if (body && selected.end < text.length && !/[\r\n]$/.test(body)) body += newline;
  if (!body && selected.body === selected.end) return text;
  const nextText = text.slice(0, selected.body) + body + text.slice(selected.end);
  const next = sections(nextText).find((h) => h.start === selected.start);
  const leading = needsNewline ? body.match(/^(?:\r\n|\r|\n)/)?.[0].length ?? 0 : 0;
  if (
    !next ||
    (needsNewline && !leading) ||
    next.body !== selected.body + leading ||
    next.end !== selected.body + body.length ||
    next.name !== selected.name ||
    next.level !== selected.level
  )
    throw new WorkspaceError('Replacement changes a section boundary');
  return nextText;
}
// Keep the original session field readable without migrating existing registries.
const binding = (entries, key) =>
  entries.find((entry) => entry.session === key || entry.writers?.includes(key));
const boundMessage = 'This conversation is already linked to a workspace. Use a different Pi conversation.';
async function joinWorkspaceImpl(session, name) {
  const key = sessionKey(session),
    reg = registry();
  name = label(name, 100);
  for (let attempt = 0; attempt < 50; attempt++) {
    const { revision, data } = await snapshot(reg, []);
    const existing = binding(data, key);
    if (existing && existing.name !== name) throw new WorkspaceError(boundMessage);
    const target = data.find((entry) => entry.name === name);
    if (!target) throw new WorkspaceError('Workspace not found. Check the exact name.');
    const result = { workspace: { id: target.id, name: target.name } };
    if (existing) return result;
    target.writers = [...(target.writers ?? []), key];
    // A competing create or join invalidates both checks. Re-read before retrying.
    if (await commit(reg, revision, data)) return result;
  }
  throw new WorkspaceError('Workspace registry busy; retry');
}
async function createWorkspaceImpl(session, name) {
  const key = sessionKey(session);
  name = label(name, 100);
  const reg = registry();
  await initialize(reg);
  const id = randomUUID(),
    dir = workspaceDir(id);
  await initialize(dir);
  try {
    const initial = {
      nodes: {
        root: { id: 'root', parent: null, kind: 'directory', title: name, summary: name, markdown: '' },
      },
    };
    if (!(await commit(dir, '', initial))) throw new WorkspaceError('Workspace creation failed');
    for (let attempt = 0; attempt < 50; attempt++) {
      const { revision, data } = await snapshot(reg, []);
      if (binding(data, key)) throw new WorkspaceError(boundMessage);
      if (data.some((v) => v.name === name))
        throw new WorkspaceError('Workspace name already exists. To share it, use /workspace join <name>.');
      if (await commit(reg, revision, [...data, { id, name, session: key }]))
        return { workspace: { id, name } };
    }
    throw new WorkspaceError('Workspace creation busy; retry');
  } catch (e) {
    // A timed-out update-ref might nevertheless have committed. Never remove a
    // repository that the registry may already expose.
    let state;
    try {
      state = await snapshot(reg, []);
    } catch {
      throw e;
    }
    if (state.data.some((entry) => entry.id === id)) return { workspace: { id, name } };
    await rm(dir, { recursive: true, force: true });
    throw e;
  }
}
// Only the saved workspace ID may accompany a live browser roster row.
export async function linkedWorkspaceId(session) {
  return (await forSession(session)).id;
}
async function forSession(session) {
  const key = sessionKey(session),
    { data } = await snapshot(registry(), []);
  const found = binding(data, key);
  if (!found) throw new WorkspaceError('No workspace bound to this session');
  return { id: found.id, name: found.name };
}
async function workspaceToolImpl(session, operation, args = {}) {
  const allowed = {
    list_workspace: ['parent', 'offset', 'revision'],
    read_workspace: ['id', 'view', 'index', 'offset', 'revision'],
    create_workspace_page: ['parent', 'kind', 'title', 'summary', 'markdown'],
    update_workspace_page: ['id', 'base', 'markdown', 'summary', 'title', 'index'],
  };
  if (!Object.hasOwn(allowed, operation)) throw new WorkspaceError('Unknown workspace operation');
  argsOnly(args, allowed[operation]);
  const workspace = await forSession(session),
    dir = workspaceDir(workspace.id);
  const { revision, data } = await snapshot(dir, null);
  if (!data || !revision) throw new WorkspaceError('Workspace unavailable');
  if (operation === 'list_workspace') return list(workspace, data, args, revision);
  if (operation === 'read_workspace') return readNode(workspace, data, revision, args, false);
  if (operation === 'create_workspace_page') {
    const parent = node(data, args.parent ?? 'root');
    if (parent.kind !== 'directory') throw new WorkspaceError('Parent must be a directory');
    if (!['directory', 'page'].includes(args.kind)) throw new WorkspaceError('Invalid node kind');
    const title = label(args.title, 100),
      summary = label(args.summary, 240);
    if (args.markdown !== undefined && typeof args.markdown !== 'string')
      throw new WorkspaceError('Invalid Markdown');
    const id = randomUUID();
    data.nodes[id] = {
      id,
      parent: parent.id,
      kind: args.kind,
      title,
      summary,
      markdown: args.markdown ?? '',
    };
    if (!(await commit(dir, revision, data))) throw new WorkspaceError('Workspace changed; retry');
    return { id, title };
  }
  const n = node(data, args.id);
  if (args.base !== hash(`${workspace.id}:${n.id}:${revision}`))
    throw new WorkspaceError('Revision changed; read again');
  if (args.title !== undefined) n.title = label(args.title, 100);
  if (args.summary !== undefined) n.summary = label(args.summary, 240);
  if (args.markdown !== undefined && typeof args.markdown !== 'string')
    throw new WorkspaceError('Invalid Markdown');
  if (args.index !== undefined) {
    if (typeof args.markdown !== 'string') throw new WorkspaceError('Section Markdown required');
    n.markdown = replaceSection(n.markdown, args.index, args.markdown);
  } else if (args.markdown !== undefined) n.markdown = args.markdown;
  if (!(await commit(dir, revision, data))) throw new WorkspaceError('Revision changed; read again');
  return { id: n.id, title: n.title };
}
async function browseWorkspaceImpl(args = {}) {
  argsOnly(args, ['workspace', 'parent', 'id', 'view', 'index', 'offset', 'revision']);
  const { data: entries } = await snapshot(registry(), []);
  if (args.workspace === undefined) {
    if (Object.keys(args).length) throw new WorkspaceError('Workspace required');
    return { items: entries.map(({ id, name }) => ({ id, name })) };
  }
  if (typeof args.workspace !== 'string' || !uuid.test(args.workspace))
    throw new WorkspaceError('Workspace not found');
  const found = entries.find((v) => v.id === args.workspace);
  if (!found) throw new WorkspaceError('Workspace not found');
  const workspace = { id: found.id, name: found.name },
    { revision, data } = await snapshot(workspaceDir(workspace.id), null);
  if (!data || !revision) throw new WorkspaceError('Workspace unavailable');
  if (args.id !== undefined) {
    if (args.parent !== undefined) throw new WorkspaceError('Invalid workspace arguments');
    return readNode(workspace, data, revision, args, true);
  }
  if (args.view !== undefined || args.index !== undefined)
    throw new WorkspaceError('Invalid workspace arguments');
  return list(workspace, data, args, revision);
}

// Do not leak disk paths, Git diagnostics, or stack-derived internals to callers.
async function safe(call) {
  try {
    return await call();
  } catch (error) {
    if (error instanceof WorkspaceError) throw error;
    throw new Error('Workspace storage unavailable');
  }
}
export const createWorkspace = (session, name) => safe(() => createWorkspaceImpl(session, name));
export const joinWorkspace = (session, name) => safe(() => joinWorkspaceImpl(session, name));
export const workspaceTool = (session, operation, args) =>
  safe(() => workspaceToolImpl(session, operation, args));
export const browseWorkspace = (args) => safe(() => browseWorkspaceImpl(args));
