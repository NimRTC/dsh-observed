// Bundle packaging checks: the npm tarball must be an installable DSH bundle
// (dsh.bundle.patch declared + patch file shipped + plugin entry present),
// and the plugin module must register its tools against a fake host.
// Platform-independent: no sandbox needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('package.json declares dsh.bundle.patch pointing at a shipped file', () => {
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
  const patchPath = path.join(root, 'cordis.patch.yml');
  assert.ok(fs.existsSync(patchPath), 'cordis.patch.yml missing');
  const yml = fs.readFileSync(patchPath, 'utf8');
  assert.match(yml, /- insert:/);
  assert.ok(yml.includes(`name: ${pkg.name}`), `patch must reference package name ${pkg.name}:\n${yml}`);
  assert.ok((pkg.files || []).includes('cordis.patch.yml'), 'cordis.patch.yml must be in files[]');
  // engines.dsh must admit every current DSH line including prereleases
  // (the `>=X.Y.0-0` clauses), or a strict host would refuse a working bundle.
  assert.equal(pkg.engines?.dsh, '>=0.2.0-0 || >=0.3.0-0 || >=0.4.0-0');
  assert.equal(pkg.main, 'lib/plugin.mjs');
  assert.ok(fs.existsSync(path.join(root, pkg.main)), 'bundle entry (main) missing');
});

test('npm pack ships the patch, the entry, and the CLI', () => {
  const r = spawnSync('npm', ['pack', '--dry-run', '--json'], { cwd: root, encoding: 'utf8', shell: process.platform === 'win32' });
  assert.equal(r.status, 0, r.stderr);
  const [packed] = JSON.parse(r.stdout);
  const files = packed.files.map((f) => f.path).sort();
  for (const need of ['package.json', 'cordis.patch.yml', 'lib/plugin.mjs', 'bin/dsh-observed.mjs']) {
    assert.ok(files.includes(need), `tarball missing ${need}; has: ${files.join(',')}`);
  }
});

test('plugin apply() registers both evidence tools with a fake tools service', async () => {
  const mod = await import(pathToFileURL(path.join(root, 'lib/plugin.mjs')).href);
  assert.equal(mod.name, 'dsh-observed');
  const registered = [];
  const ctx = {
    tools: {
      register(def) { registered.push(def); return () => {}; },
    },
  };
  await mod.apply(ctx);
  const names = registered.map((d) => d.name);
  assert.deepEqual(names.sort(), ['dsh_observed_board', 'dsh_observed_evidence']);
  const ev = registered.find((d) => d.name === 'dsh_observed_evidence');
  const text = await ev.execute({ spec: 'dsh-plugin-guard@0.1.1' });
  assert.match(text, /Evidence page: https:\/\/nimrtc\.github\.io\/dsh-observed\/p\/dsh-plugin-guard_0\.1\.1\//);
  assert.match(text, /dsh-observed scan dsh-plugin-guard@0\.1\.1/);
  const bad = await ev.execute({ spec: 'a b' });
  assert.match(bad, /Provide a single spec/);
  const board = registered.find((d) => d.name === 'dsh_observed_board');
  assert.match(await board.execute({}), /nimrtc\.github\.io\/dsh-observed\/leaderboard\//);
});
