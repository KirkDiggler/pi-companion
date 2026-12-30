import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadActivityTargets } from './activity-targets.mjs';

function withConfig(content, run) {
  const dir = mkdtempSync(join(tmpdir(), 'activity-target-test-'));
  const file = join(dir, 'activity.json');
  try {
    writeFileSync(file, content);
    return run(loadActivityTargets(file), file, dir);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const config = (targets) => JSON.stringify({ targets });
const target = { path: '/work/project/README.md', label: 'Public readme' };

test('only configured exact lexical paths return the explicitly configured label', () => {
  withConfig(config([target]), (lookup) => {
    assert.equal(lookup('/work/project', 'README.md'), 'Public readme');
    assert.equal(lookup('/work', 'project/README.md'), 'Public readme');
    assert.equal(lookup(undefined, '/work/project/README.md'), 'Public readme');
    for (const p of ['readme.md', 'README.md.bak', '/other/README.md', '/work/project/README.md/child']) {
      assert.equal(lookup('/work/project', p), undefined);
    }
    assert.equal(lookup('/unlisted', 'README.md'), undefined);
  });
});

test('rejects noncanonical paths and invalid relative cwd without normalization', () => {
  withConfig(config([target]), (lookup) => {
    for (const p of ['', '.', '..', './README.md', '../project/README.md', 'dir/../README.md', 'dir//README.md', 'README.md/', '~', '~/README.md', '~user/README.md', '/work//project/README.md', '/work/./project/README.md', '/work/project/../project/README.md', '/work/project/README.md/', 'README.md\n', 'README.md\u0085', 'README.md\u2028', 'README.md\\x', null, 1, {}, ['README.md']]) {
      assert.equal(lookup('/work/project', p), undefined, String(p));
    }
    for (const cwd of ['', '.', '/work//project', '/work/project/', '/work/./project', '/work/project/..', '~/work', null, 1]) {
      assert.equal(lookup(cwd, 'README.md'), undefined, String(cwd));
    }
    assert.equal(lookup('/', 'work/project/README.md'), 'Public readme');
  });
});

test('invalid configuration fails closed as a whole', () => {
  const invalid = [
    '', '{', 'null', '[]', '{}', '{"targets":null}', '{"targets":[],"extra":1}',
    config([target, target]),
    config([target, { path: target.path, label: 'Different' }]),
    config([target, { path: '/a', label: 'Invalid ' }]),
    config([target, { path: '/a', label: '' }]),
    config([target, { path: '/a', label: '_bad' }]),
    config([target, { path: '/a', label: 'bad\nlabel' }]),
    config([target, { path: '/a', label: 'bad\n' }]),
    config([target, { path: '/a', label: 'bad\u2028' }]),
    config([target, { path: '/a', label: 'x'.repeat(65) }]),
    config([target, { path: 'relative', label: 'Valid' }]),
    config([target, { path: '/a/../b', label: 'Valid' }]),
    config([target, { path: '/a//b', label: 'Valid' }]),
    config([target, { path: '/a/', label: 'Valid' }]),
    config([target, { path: '/a', label: 'Valid', extra: true }]),
    config([target, null]),
    JSON.stringify({ targets: Array.from({ length: 65 }, (_, i) => ({ path: `/x/${i}`, label: 'OK' })) }),
    '{"targets":[],"targets":[{"path":"/work/project/README.md","label":"Public readme"}]}',
    '{"targets":[],"\\u0074argets":[{"path":"/work/project/README.md","label":"Public readme"}]}',
    '{"targets":[{"path":"/bad","path":"/work/project/README.md","label":"Public readme"}]}',
  ];
  for (const text of invalid) withConfig(text, (lookup) => assert.equal(lookup('/work/project', 'README.md'), undefined, text));
});

test('allows boundaries and rejects oversized or malformed UTF-8 files', () => {
  const targets = Array.from({ length: 64 }, (_, i) => ({ path: `/x/${i}`, label: i === 0 ? 'A'.repeat(64) : `Label ${i}` }));
  withConfig(config(targets), (lookup) => assert.equal(lookup('/x', '0'), 'A'.repeat(64)));
  const json = config([target]);
  withConfig(json + ' '.repeat(65536 - Buffer.byteLength(json)), (lookup) => assert.equal(lookup('/work/project', 'README.md'), 'Public readme'));
  withConfig(json + ' '.repeat(65537 - Buffer.byteLength(json)), (lookup) => assert.equal(lookup('/work/project', 'README.md'), undefined));
  withConfig(Buffer.concat([Buffer.from(config([target])), Buffer.from([0xff])]), (lookup) => assert.equal(lookup('/work/project', 'README.md'), undefined));
});

test('missing files, directories and later config changes fail safely or preserve the snapshot', () => {
  withConfig(config([target]), (lookup, file, dir) => {
    writeFileSync(file, config([{ path: target.path, label: 'Changed' }]));
    assert.equal(lookup('/work/project', 'README.md'), 'Public readme');
    assert.equal(loadActivityTargets(file)('/work/project', 'README.md'), 'Changed');
    assert.equal(loadActivityTargets(join(dir, 'missing'))('/work/project', 'README.md'), undefined);
    mkdirSync(join(dir, 'directory'));
    assert.equal(loadActivityTargets(join(dir, 'directory'))('/work/project', 'README.md'), undefined);
  });
});
