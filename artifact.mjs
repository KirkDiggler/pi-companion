// A free-form Markdown page. Only revisions reachable from the session tip are readable.
import { execFile } from 'node:child_process';
import { mkdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const ref = 'refs/heads/document';
const mapRef = 'refs/heads/shape-map';
function store(id) {
  if (!/^[a-f0-9-]{16,64}$/i.test(id)) throw Error('Invalid session');
  const root = process.env.COMPANION_HOME || join(homedir(), '.pi', 'companion');
  const dir = join(root, `${id}.git`);
  function git(args, input = '') {
    return new Promise((resolve, reject) => {
      const child = execFile(
        'git',
        ['--git-dir', dir, '-c', 'core.hooksPath=/dev/null', ...args],
        {
          timeout: 5000,
          maxBuffer: 4 * 1024 * 1024,
          env: {
            PATH: process.env.PATH,
            GIT_CONFIG_NOSYSTEM: '1',
            GIT_CONFIG_GLOBAL: '/dev/null',
            GIT_AUTHOR_NAME: 'Pi Companion',
            GIT_AUTHOR_EMAIL: 'local@localhost',
            GIT_COMMITTER_NAME: 'Pi Companion',
            GIT_COMMITTER_EMAIL: 'local@localhost',
          },
        },
        (error, out) => (error ? reject(error) : resolve(out)),
      );
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    });
  }
  return { dir, git };
}
// Import a snapshot, never alias two sessions. update-ref with a zero old value
// protects a child edit racing the initial check. No parent remote is configured.
export async function inherit(id, source) {
  if (!source) return;
  const { dir, git } = store(id);
  for (const [kind, target] of [
    ['page', ref],
    ['shape_map', mapRef],
  ]) {
    const pin = source.pins[kind];
    if (!pin || !/^[0-9a-f]{40}$/.test(pin)) continue;
    const map = target === mapRef;
    if ((await read(id, '', map)).current) continue;
    for (const ancestor of source.ancestors.slice(0, 16)) {
      if (ancestor === id) continue;
      const parent = store(ancestor);
      if (!(await read(ancestor, '', map)).revisions.some((v) => v.id === pin)) continue;
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await git(['init', '--bare', '--quiet', '--object-format=sha1', '--initial-branch=document']);
      await git([
        'fetch',
        '--quiet',
        '--no-tags',
        '--no-write-fetch-head',
        '--no-auto-maintenance',
        '--no-recurse-submodules',
        parent.dir,
        pin,
      ]);
      try {
        await git(['update-ref', target, pin, '0'.repeat(40)]);
      } catch (error) {
        if (!(await read(id, '', map)).current) throw error;
      }
      break;
    }
  }
}
export async function save(id, base, text, summary, map = false) {
  const target = map ? mapRef : ref;
  const { dir, git } = store(id);
  if (base !== 'new' && !/^[0-9a-f]{40}$/.test(base)) throw Error('Supply the current revision or new');
  if (
    !text.trim() ||
    Buffer.byteLength(text) > (map ? 1024 : 256) * 1024 ||
    !summary?.trim() ||
    summary.length > 180 ||
    /[\r\n\0]/.test(summary)
  )
    throw Error('Expected Markdown and a short one-line summary');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await git(['init', '--bare', '--quiet', '--object-format=sha1', '--initial-branch=document']);
  const blob = (await git(['hash-object', '-w', '--stdin'], text)).trim();
  const tree = (await git(['mktree'], `100644 blob ${blob}\t${map ? 'map.json' : 'page.md'}\n`)).trim();
  const parents = base === 'new' ? [] : ['-p', base];
  const revision = (await git(['commit-tree', tree, ...parents, '-m', summary])).trim();
  // Compare and swap; two writers cannot both advance from the same revision.
  await git(['update-ref', target, revision, base === 'new' ? '0'.repeat(40) : base]);
  return revision;
}
// Check only the Page tip after an asynchronous read; do not reread its contents.
export async function currentRevision(id) {
  const { dir, git } = store(id);
  try {
    await stat(join(dir, 'HEAD'));
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
  const refs = await git(['for-each-ref', '--format=%(refname) %(objectname)', ref]);
  return refs.split('\n').find(row => row.startsWith(ref + ' '))?.slice(ref.length + 1) || '';
}
export async function read(id, revision = '', map = false) {
  const target = map ? mapRef : ref;
  const { dir, git } = store(id);
  const missing = () => {
    throw Error('Unknown revision');
  };
  if (revision && !/^[0-9a-f]{40}$/.test(revision)) missing();
  try {
    await stat(join(dir, 'HEAD'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    if (revision) missing();
    return { current: '', revision: '', text: '', revisions: [] };
  }
  if (
    !(await git(['for-each-ref', '--format=%(refname)', target])).trim().split('\n').includes(target)
  ) {
    if (revision) missing();
    return { current: '', revision: '', text: '', revisions: [] };
  }
  const log = await git(['log', '--format=%H %s', target]);
  const revisions = log
    .trimEnd()
    .split('\n')
    .map((row) => ({ id: row.slice(0, 40), summary: row.slice(41) }));
  const current = revisions[0].id;
  revision ||= current;
  if (!revisions.some((entry) => entry.id === revision)) missing();
  return {
    current,
    revision,
    revisions,
    text: await git(['show', `${revision}:${map ? 'map.json' : 'page.md'}`]),
  };
}
