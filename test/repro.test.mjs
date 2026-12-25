// Reproducibility double-run tests.
// Runs on any platform (no sandbox): compares synthetic evidence@1 files
// and checks the sample picker over a synthetic dataset index.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDataset } from '../lib/dataset.mjs';
import { compareEvidenceDirs, pickReproSample } from '../lib/repro.mjs';

function ev(pkg, version, over = {}) {
  const base = {
    schema: 'dsh-observed/evidence@1', package: pkg, version, spec: `${pkg}@${version}`,
    generated_at: '2026-12-25T00:00:00.000Z', tarball_sha256: 'abc123', host_profile: 'dsh@0.2.x',
    phases: [{ name: 'load', ran: true, exit: 0 }], observations: [],
    canary: { injected: 7, touched: 0, touched_paths: [], toolchain_touched_paths: [] },
    network: { attempts: [], execs: [], target_classes: {} },
    coverage: { judgeable: true, levels_reached: ['L0', 'L1', 'L2'], unjudgeable_reason: null },
    reproduce: `dsh-observed scan ${pkg}@${version}`,
  };
  return { ...base, ...over };
}
function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-obs-repro-')); }
function writeBatch(rows) {
  const dir = tmpdir();
  rows.forEach((e, i) => fs.writeFileSync(path.join(dir, `f${i}.json`), JSON.stringify(e)));
  return dir;
}

test('compareEvidenceDirs: identical hard fields pass even when observations differ (soft)', () => {
  const a = writeBatch([ev('dsh-a', '1.0.0'), ev('dsh-b', '2.0.0')]);
  const b = writeBatch([
    ev('dsh-a', '1.0.0', { observations: [{ kind: 'file_read', phase: 'load', path: '/tmp/x', count: 1, verdict: 'plugin' }] , generated_at: '2026-12-26T00:00:00.000Z' }),
    ev('dsh-b', '2.0.0'),
  ]);
  const r = compareEvidenceDirs(a, b);
  assert.equal(r.common, 2);
  assert.equal(r.hard_mismatches.length, 0);
  assert.equal(r.soft_diffs.length, 1);
  assert.equal(r.ok, true);
});

test('compareEvidenceDirs: hard-field flips are caught (levels, canary, network, tarball)', () => {
  const a = writeBatch([
    ev('dsh-a', '1.0.0'),
    ev('dsh-b', '1.0.0'),
    ev('dsh-c', '1.0.0'),
    ev('dsh-d', '1.0.0'),
  ]);
  const b = writeBatch([
    ev('dsh-a', '1.0.0', { coverage: { judgeable: true, levels_reached: ['L0'], unjudgeable_reason: null } }),
    ev('dsh-b', '1.0.0', { canary: { injected: 7, touched: 1, touched_paths: ['/tmp/home/.npmrc'], toolchain_touched_paths: [] } }),
    ev('dsh-c', '1.0.0', { network: { attempts: ['10.255.255.254:443'], execs: [] } }),
    ev('dsh-d', '1.0.0', { tarball_sha256: 'different' }),
  ]);
  const r = compareEvidenceDirs(a, b);
  assert.equal(r.ok, false);
  const bySpecField = new Set(r.hard_mismatches.map((m) => `${m.spec}:${m.field}`));
  assert.ok(bySpecField.has('dsh-a@1.0.0:levels_reached'));
  assert.ok(bySpecField.has('dsh-b@1.0.0:canary_touched'));
  assert.ok(bySpecField.has('dsh-c@1.0.0:network_attempts'));
  assert.ok(bySpecField.has('dsh-d@1.0.0:tarball_sha256'));
});

test('compareEvidenceDirs: subset mode tolerates rows only in A, full mode does not', () => {
  const a = writeBatch([ev('dsh-a', '1.0.0'), ev('dsh-b', '1.0.0'), ev('dsh-c', '1.0.0')]);
  const b = writeBatch([ev('dsh-a', '1.0.0')]);
  assert.equal(compareEvidenceDirs(a, b).ok, false);
  const sub = compareEvidenceDirs(a, b, { subset: true });
  assert.equal(sub.ok, true);
  assert.deepEqual(sub.only_a.sort(), ['dsh-b@1.0.0', 'dsh-c@1.0.0']);
  // a spec present only in the re-run sample is still a failure
  const b2 = writeBatch([ev('dsh-a', '1.0.0'), ev('dsh-z', '9.9.9')]);
  assert.equal(compareEvidenceDirs(a, b2, { subset: true }).ok, false);
});

test('pickReproSample: forced canary/network rows, unjudgeable slice, deterministic', () => {
  const batch = tmpdir(), data = tmpdir();
  const rows = [];
  for (let i = 0; i < 40; i++) rows.push(ev(`dsh-p${i}`, '1.0.0'));
  rows[3] = ev('dsh-p3', '1.0.0', { canary: { injected: 7, touched: 1, touched_paths: ['/tmp/home/.npmrc'], toolchain_touched_paths: [] } });
  rows[5] = ev('dsh-p5', '1.0.0', { network: { attempts: ['127.0.0.1:8080'], execs: [] } });
  rows[7] = ev('dsh-p7', '1.0.0', { coverage: { judgeable: false, levels_reached: [], unjudgeable_reason: 'ERR_MODULE_NOT_FOUND' } });
  rows[9] = ev('dsh-p9', '1.0.0', { coverage: { judgeable: false, levels_reached: [], unjudgeable_reason: 'ERR_MODULE_NOT_FOUND' } });
  rows.forEach((e, i) => fs.writeFileSync(path.join(batch, `f${i}.json`), JSON.stringify(e)));
  const built = buildDataset({ batchDir: batch, outDir: data, date: '2026-12-25', subset: 'test' });
  const selection = {
    schema: 'dsh-observed/selection@1',
    strata: {
      popular: built.index.entries.slice(0, 30).map((e) => ({ spec: e.spec })),
      redline: built.index.entries.slice(30).map((e) => ({ spec: e.spec })),
    },
  };
  const s1 = pickReproSample({ index: built.index, selection, targetTotal: 12 });
  const specs = s1.map((s) => s.spec);
  assert.ok(specs.includes('dsh-p3@1.0.0'), 'canary row forced');
  assert.ok(specs.includes('dsh-p5@1.0.0'), 'network row forced');
  assert.equal(s1.find((s) => s.spec === 'dsh-p3@1.0.0').reason, 'canary_touched');
  assert.equal(s1.find((s) => s.spec === 'dsh-p5@1.0.0').reason, 'network_attempts');
  assert.ok(s1.some((s) => s.reason === 'unjudgeable_sample'), 'some unjudgeable rows sampled');
  assert.ok(s1.some((s) => s.stratum === 'redline'), 'both strata represented');
  // deterministic: same input, same output order
  const s2 = pickReproSample({ index: built.index, selection, targetTotal: 12 });
  assert.deepEqual(s2, s1);
  // no duplicates
  assert.equal(new Set(specs).size, specs.length);
});
