// M2 unit tests: dataset builder + version diff over synthetic evidence@1.
// No sandbox required; runs on Windows too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDataset, readDatasetIndex, safeName } from '../lib/dataset.mjs';
import { diffEvidence, formatDiff, normalizeObsPath } from '../lib/diff.mjs';
import { buildSite } from '../lib/site.mjs';

function ev(package_, version, over = {}) {
  return {
    schema: 'dsh-observed/evidence@1',
    package: package_, version, spec: `${package_}@${version}`,
    generated_at: '2026-12-25T00:00:00.000Z', tarball_sha256: 'abc',
    host_profile: 'dsh@0.2.x',
    phases: [{ name: 'load', ran: true, exit: 0 }, { name: 'invoke', ran: true, exit: 0, level: 'L2' }],
    observations: [], canary: { injected: 7, touched: 0, touched_paths: [] },
    network: { attempts: [], execs: [] },
    coverage: { judgeable: true, levels_reached: ['L0', 'L1', 'L2'], unjudgeable_reason: null },
    l1: { tools: [], events: [], injects: [], service_calls: [] },
    l2: { tools_registered: [], events_registered: [], invoke: { attempted_tools: 0, succeeded_tools: 0, attempted_events: 0, succeeded_events: 0 } },
    reproduce: `dsh-observed scan ${package_}@${version}`,
    ...over,
  };
}

function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-obs-test-')); }

test('safeName sanitizes scoped specs', () => {
  assert.equal(safeName('@stardustlc/dsh-updates@1.0.0'), '_stardustlc_dsh-updates_1.0.0');
});

test('buildDataset: writes dated files + index, skips invalid/duplicate/summary', () => {
  const batch = tmpdir(), out = tmpdir();
  fs.writeFileSync(path.join(batch, 'summary.json'), '{"not":"evidence"}');
  fs.writeFileSync(path.join(batch, 'a.json'), JSON.stringify(ev('dsh-a', '1.0.0')));
  fs.writeFileSync(path.join(batch, 'b.json'), JSON.stringify(ev('dsh-b', '2.0.0', {
    canary: { injected: 7, touched: 1, touched_paths: ['/tmp/home/.npmrc'] },
    network: { attempts: [{ host: 'x' }], execs: [] },
  })));
  fs.writeFileSync(path.join(batch, 'bad.json'), '{nope');
  fs.writeFileSync(path.join(batch, 'dup.json'), JSON.stringify(ev('dsh-a', '1.0.0')));
  fs.writeFileSync(path.join(batch, 'not-ev.json'), JSON.stringify({ schema: 'other@1' }));

  const r = buildDataset({ batchDir: batch, outDir: out, date: '2026-12-25', subset: 'redline-head' });
  assert.equal(r.date, '2026-12-25');
  assert.equal(r.index.total, 2);
  assert.equal(r.index.judgeable, 2);
  assert.equal(r.index.subset, 'redline-head');
  assert.deepEqual(r.index.packages_with_canary_touch, ['dsh-b@2.0.0']);
  assert.deepEqual(r.index.packages_with_network, ['dsh-b@2.0.0']);
  assert.equal(r.skipped.length, 3); // bad, dup, not-ev (summary excluded silently)
  assert.ok(fs.existsSync(path.join(out, '2026-12-25', 'dsh-a_1.0.0.json')));
  assert.ok(fs.existsSync(path.join(out, '2026-12-25', 'index.json')));
  assert.ok(fs.existsSync(path.join(out, 'index.json')));

  const idx = readDatasetIndex(out);
  assert.equal(idx.schema, 'dsh-observed/dataset@1');
  assert.equal(idx.entries.length, 2);
  assert.deepEqual(idx.L1_rate, 1);
});

test('buildDataset: unjudgeable entries retained with reason, rates over all entries', () => {
  const batch = tmpdir(), out = tmpdir();
  fs.writeFileSync(path.join(batch, 'x.json'), JSON.stringify(ev('dsh-x', '0.1.0', {
    coverage: { judgeable: false, levels_reached: ['L0'], unjudgeable_reason: 'ERR_MODULE_NOT_FOUND' },
  })));
  fs.writeFileSync(path.join(batch, 'y.json'), JSON.stringify(ev('dsh-y', '0.2.0')));
  const r = buildDataset({ batchDir: batch, outDir: out, date: '2026-12-26' });
  assert.equal(r.index.total, 2);
  assert.equal(r.index.judgeable, 1);
  assert.equal(r.index.judgeable_rate, 0.5);
  const x = r.index.entries.find((e) => e.package === 'dsh-x');
  assert.equal(x.unjudgeable_reason, 'ERR_MODULE_NOT_FOUND');
});

test('diffEvidence: identical evidence -> changed=false, zero drift', () => {
  const a = ev('dsh-a', '1.0.0', { observations: [{ kind: 'file_read', phase: 'load', path: '/tmp/home/.npmrc', count: 2, verdict: 'plugin' }] });
  const d = diffEvidence(a, JSON.parse(JSON.stringify(a)));
  assert.equal(d.changed, false);
  assert.equal(d.drift.added, 0);
  assert.equal(d.drift.removed, 0);
  assert.equal(d.drift.rate, 0);
});

test('diffEvidence: added/removed/count-changed obs, canary, tools', () => {
  const a = ev('dsh-a', '1.0.0', {
    observations: [
      { kind: 'file_read', phase: 'load', path: '/tmp/home/.npmrc', count: 1, verdict: 'plugin' },
      { kind: 'exec', phase: 'invoke', path: '/usr/bin/sh', count: 1, verdict: 'plugin' },
    ],
    canary: { injected: 7, touched: 0, touched_paths: [] },
    l1: { tools: ['old-tool'], events: [], injects: [], service_calls: [] },
  });
  const b = ev('dsh-a', '1.1.0', {
    observations: [
      { kind: 'file_read', phase: 'load', path: '/tmp/home/.npmrc', count: 3, verdict: 'plugin' },
      { kind: 'network_attempt', phase: 'invoke', path: 'example.com:443', count: 1, verdict: 'plugin' },
    ],
    canary: { injected: 7, touched: 1, touched_paths: ['/tmp/home/.npmrc'] },
    l1: { tools: [], events: [], injects: [], service_calls: [] },
    l2: { tools_registered: ['new-tool'], events_registered: [], invoke: { attempted_tools: 1, succeeded_tools: 1, attempted_events: 0, succeeded_events: 0 } },
  });
  const d = diffEvidence(a, b);
  assert.equal(d.changed, true);
  assert.equal(d.same_package, true);
  assert.equal(d.from.version, '1.0.0');
  assert.equal(d.to.version, '1.1.0');
  assert.equal(d.observations.added.length, 1);
  assert.equal(d.observations.added[0].kind, 'network_attempt');
  assert.equal(d.observations.removed.length, 1);
  assert.equal(d.observations.removed[0].path, '/usr/bin/sh');
  assert.equal(d.observations.count_changed.length, 1);
  assert.equal(d.observations.count_changed[0].from, 1);
  assert.equal(d.observations.count_changed[0].to, 3);
  assert.deepEqual(d.canary.paths.added, ['/tmp/home/.npmrc']);
  assert.deepEqual(d.registration_surface.tools.added, ['new-tool']);
  assert.deepEqual(d.registration_surface.tools.removed, ['old-tool']);
  assert.ok(d.drift.rate > 0 && d.drift.rate <= 1);
  const text = formatDiff(d);
  assert.match(text, /dsh-a: 1\.0\.0 -> 1\.1\.0/);
  assert.match(text, /network_attempt/);
});

test('normalizeObsPath: npm timestamped debug logs collapse to one key', () => {
  const a = normalizeObsPath('/tmp/home/.npm/_logs/2026-12-24T21_55_43_407Z-debug-0.log');
  const b = normalizeObsPath('/tmp/home/.npm/_logs/2026-12-24T21_58_40_354Z-debug-0.log');
  assert.equal(a, b);
  assert.equal(normalizeObsPath('/tmp/home/.npmrc'), '/tmp/home/.npmrc');
  const e1 = ev('dsh-a', '1.0.0', { observations: [{ kind: 'file_read', phase: 'load', path: '/tmp/home/.npm/_logs/2026-12-24T21_55_43_407Z-debug-0.log', count: 1, verdict: 'plugin' }] });
  const e2 = ev('dsh-a', '1.0.1', { observations: [{ kind: 'file_read', phase: 'load', path: '/tmp/home/.npm/_logs/2026-12-24T22_01_00_000Z-debug-0.log', count: 1, verdict: 'plugin' }] });
  const d = diffEvidence(e1, e2);
  assert.equal(d.drift.added, 0);
  assert.equal(d.drift.removed, 0);
  assert.equal(d.changed, false);
});

test('diffEvidence: different packages flagged, not rejected', () => {
  const d = diffEvidence(ev('dsh-a', '1.0.0'), ev('dsh-b', '2.0.0'));
  assert.equal(d.same_package, false);
  assert.match(formatDiff(d), /different packages/);
});

test('buildSite: index + evidence pages with three sections, diff page for multi-version pkg', () => {
  const batch = tmpdir(), data = tmpdir(), site = tmpdir();
  const a1 = ev('dsh-a', '1.0.0', { observations: [{ kind: 'file_read', phase: 'load', path: '/tmp/home/.npmrc', count: 1, verdict: 'plugin' }], canary: { injected: 7, touched: 1, touched_paths: ['/tmp/home/.npmrc'] } });
  const a2 = ev('dsh-a', '1.1.0', { observations: [{ kind: 'network_attempt', phase: 'invoke', path: 'example.com:443', count: 1, verdict: 'plugin' }] });
  const b1 = ev('dsh-b', '2.0.0', { coverage: { judgeable: false, levels_reached: ['L0'], unjudgeable_reason: 'ERR_MODULE_NOT_FOUND' } });
  fs.writeFileSync(path.join(batch, 'a1.json'), JSON.stringify(a1));
  fs.writeFileSync(path.join(batch, 'a2.json'), JSON.stringify(a2));
  fs.writeFileSync(path.join(batch, 'b1.json'), JSON.stringify(b1));
  buildDataset({ batchDir: batch, outDir: data, date: '2026-12-25', subset: 'test' });
  const r = buildSite({ dataDir: data, outDir: site });
  assert.equal(r.total, 3);
  assert.equal(r.pages, 3);
  assert.equal(r.diffs, 1);
  const idx = fs.readFileSync(path.join(site, 'index.html'), 'utf8');
  assert.match(idx, /dsh-observed/);
  assert.match(idx, /judgeable: 2\/3|66\.7%/);
  assert.match(idx, /Not covered|not a safety verdict/i);
  const pageA2 = fs.readFileSync(path.join(site, 'p', 'dsh-a_1.1.0', 'index.html'), 'utf8');
  assert.match(pageA2, /Observed/);
  assert.match(pageA2, /Not observed/);
  assert.match(pageA2, /Not covered/);
  assert.match(pageA2, /network_attempt|example\.com/);
  assert.match(pageA2, /dsh-observed scan dsh-a@1\.1\.0/);
  const pageB = fs.readFileSync(path.join(site, 'p', 'dsh-b_2.0.0', 'index.html'), 'utf8');
  assert.match(pageB, /ERR_MODULE_NOT_FOUND/);
  const diffIndex = fs.readFileSync(path.join(site, 'diff', 'index.html'), 'utf8');
  assert.match(diffIndex, /dsh-a/);
  assert.ok(fs.existsSync(path.join(site, 'data', '2026-12-25', 'dsh-a_1.0.0.json')));
  assert.ok(fs.existsSync(path.join(site, 'data', '2026-12-25', 'index.json')));
});
