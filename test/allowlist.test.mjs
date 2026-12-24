// M3 allowlist tests: mechanical filter over observed facts only.
// Runs on any platform (no sandbox).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDataset } from '../lib/dataset.mjs';
import { buildAllowlist, writeAllowlist, levelAtLeast } from '../lib/allowlist.mjs';

function ev(package_, version, over = {}) {
  const base = {
    schema: 'dsh-observed/evidence@1',
    package: package_, version, spec: `${package_}@${version}`,
    generated_at: '2026-12-25T00:00:00.000Z', tarball_sha256: 'abc',
    host_profile: 'dsh@0.2.x',
    phases: [], observations: [],
    canary: { injected: 7, touched: 0, touched_paths: [] },
    network: { attempts: [], execs: [] },
    coverage: { judgeable: true, levels_reached: ['L0', 'L1', 'L2'], unjudgeable_reason: null },
    reproduce: `dsh-observed scan ${package_}@${version}`,
  };
  return { ...base, ...over };
}
function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-obs-allow-')); }
function setup() {
  const batch = tmpdir(), data = tmpdir();
  const cleanL2 = ev('dsh-clean', '1.0.0');
  const canary = ev('dsh-canary', '1.0.0', { canary: { injected: 7, touched: 1, touched_paths: ['/tmp/home/.npmrc'] }, observations: [{ kind: 'file_read', phase: 'load', path: '/tmp/home/.npmrc', count: 1, verdict: 'plugin' }] });
  const net = ev('dsh-net', '1.0.0', { network: { attempts: [{ target: 'x:443' }], execs: [] } });
  const l0only = ev('dsh-l0', '1.0.0', { coverage: { judgeable: true, levels_reached: ['L0'], unjudgeable_reason: null } });
  const unjudgeable = ev('dsh-unjudgeable', '1.0.0', { coverage: { judgeable: false, levels_reached: [], unjudgeable_reason: 'ERR_MODULE_NOT_FOUND' } });
  for (const [name, e] of [['clean', cleanL2], ['canary', canary], ['net', net], ['l0', l0only], ['unjudgeable', unjudgeable]])
    fs.writeFileSync(path.join(batch, name + '.json'), JSON.stringify(e));
  buildDataset({ batchDir: batch, outDir: data, date: '2026-12-25', subset: 'test' });
  return data;
}

test('levelAtLeast ordering', () => {
  assert.equal(levelAtLeast(['L0'], 'L0'), true);
  assert.equal(levelAtLeast(['L0'], 'L1'), false);
  assert.equal(levelAtLeast(['L0', 'L1', 'L2'], 'L1'), true);
  assert.equal(levelAtLeast([], 'L0'), false);
  assert.throws(() => levelAtLeast(['L0'], 'L9'));
});

test('buildAllowlist: default criteria (L1+, judgeable, canary=0, network=0)', () => {
  const data = setup();
  const a = buildAllowlist({ dataDir: data });
  assert.equal(a.schema, 'dsh-observed/allowlist@1');
  assert.equal(a.total, 5);
  assert.equal(a.included_count, 1);
  assert.equal(a.included[0].spec, 'dsh-clean@1.0.0');
  assert.equal(a.excluded_count, 4);
  const bySpec = new Map(a.excluded.map((r) => [r.spec, r.exclusion_reasons]));
  assert.ok(bySpec.get('dsh-canary@1.0.0').some((r) => r.includes('canary_touched')));
  assert.ok(bySpec.get('dsh-net@1.0.0').some((r) => r.includes('network_attempts')));
  assert.ok(bySpec.get('dsh-l0@1.0.0').some((r) => r.includes('below L1')));
  assert.ok(bySpec.get('dsh-unjudgeable@1.0.0').some((r) => r.includes('unjudgeable')));
  assert.match(a.note, /not a safety verdict/);
});

test('buildAllowlist: relaxed criteria admit more, still reported not hidden', () => {
  const data = setup();
  const a = buildAllowlist({ dataDir: data, minLevel: 'L2', maxCanary: 1, maxNetwork: 1 });
  // dsh-clean + dsh-canary + dsh-net all reached L2; canary/net within relaxed maxima
  assert.equal(a.included_count, 3);
  const b = buildAllowlist({ dataDir: data, minLevel: 'L0', requireJudgeable: false, maxCanary: 99, maxNetwork: 99 });
  // unjudgeable has no levels -> still below L0
  assert.equal(b.included_count, 4);
  assert.equal(b.excluded_count, 1);
  assert.equal(b.excluded[0].spec, 'dsh-unjudgeable@1.0.0');
});

test('writeAllowlist writes file parseable and equal to build', () => {
  const data = setup();
  const outFile = path.join(tmpdir(), 'nested', 'allowlist.json');
  const a = writeAllowlist({ dataDir: data, minLevel: 'L1' }, outFile);
  const parsed = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  assert.equal(parsed.included_count, a.included_count);
  assert.equal(parsed.criteria.min_level, 'L1');
});
