import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
const manifest = JSON.parse(readFileSync('package.json'));
test('Pi discovers only the bridge and supplies its own runtime peers', () => {
  assert.deepEqual(manifest.pi?.extensions, ['./bridge.ts']);
  assert.equal(manifest.name, 'pi-companion');
  for (const name of ['typebox', '@earendil-works/pi-coding-agent']) {
    assert.equal(manifest.peerDependencies[name], '*');
    assert(!manifest.dependencies[name]);
  }
});
test('the distribution includes the dashboard and relay but no trial state, tests or demo launch', () => {
  const [{ files }] = JSON.parse(
    execFileSync('npm', ['pack', '--json', '--dry-run', '--ignore-scripts'], { encoding: 'utf8' }),
  );
  const paths = files.map((f) => f.path);
  for (const file of [
    'bridge.ts',
    'local.mjs',
    'lineage.mjs',
    'activity.mjs',
    'activity-targets.mjs',
    'public-config.mjs',
    'hub.mjs',
    'index.html',
    'diagram.html',
    'phone.mjs',
    'host.mjs',
    'mac-tailnet.mjs',
    'devices.mjs',
    'passkeys.mjs',
    'travel.sh',
    'pi-companion-travel.service',
    'CHANGELOG.md',
    'phone.js',
    'workspace.mjs',
    'workspace.js',
    'surface-rail.js',
    'surface-rail.css',
    'surface-picker.js',
    'surface-picker.css',
    'surface-panes.js',
    'surface-panes.css',
    'workspace.css',
    'board.js',
    'page.js',
    'map.css',
    'map.js',
    'artifact.mjs',
    'page-tools.mjs',
    'page-access.mjs',
    'images.mjs',
    'shape.mjs',
    'map-chat.mjs',
    'dispatch.mjs',
    'document.mjs',
    'publish-map.mjs',
  ])
    assert(paths.includes(file), file);
  assert.deepEqual(
    paths.filter((s) => /\.test\.|walk\.mjs|\.superpowers|\.pem|\.git\/|enable\.sh/.test(s)),
    [],
  );
  for (const path of paths.filter((f) => /\.(?:m?js|ts|html)$/.test(f)))
    assert.doesNotMatch(readFileSync(path, 'utf8'), /\.worktrees\/|\/home\/[^/]+\/|dispatch\.sock/);
});
