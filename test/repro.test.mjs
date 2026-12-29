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

test('compareEvidenceDirs: verdict flips block (levels, tarball, host, judgeable)', () => {
  const a = writeBatch([
    ev('dsh-a', '1.0.0'),
    ev('dsh-b', '1.0.0'),
    ev('dsh-c', '1.0.0'),
    ev('dsh-d', '1.0.0'),
  ]);
  const b = writeBatch([
    ev('dsh-a', '1.0.0', { coverage: { judgeable: true, levels_reached: ['L0'], unjudgeable_reason: null } }),
    ev('dsh-b', '1.0.0', { provenance: { host_pin: { host: '@deepseek-ai/dsh@0.4.0-rc.1' } } }),
    ev('dsh-c', '1.0.0', { coverage: { judgeable: false, levels_reached: [], unjudgeable_reason: 'x' } }),
    ev('dsh-d', '1.0.0', { tarball_sha256: 'different' }),
  ]);
  const r = compareEvidenceDirs(a, b);
  assert.equal(r.ok, false);
  const bySpecField = new Set(r.hard_mismatches.map((m) => `${m.spec}:${m.field}`));
  assert.ok(bySpecField.has('dsh-b@1.0.0:host_pin'));
  assert.ok(bySpecField.has('dsh-c@1.0.0:judgeable'));
  assert.ok(bySpecField.has('dsh-d@1.0.0:tarball_sha256'));
  // A level shift is graded, not blocking: it lands in level_variance (test below).
  // (dsh-c also shows up there — its judgeable flip drops its levels too — but the
  // judgeable mismatch above is what blocks the run.)
  assert.ok(!bySpecField.has('dsh-a@1.0.0:levels_reached'));
  assert.ok(r.level_variance.some((v) => v.spec === 'dsh-a@1.0.0'));
  assert.equal(r.unstable.length, 0, 'verdict flips are not behaviour noise');
});

test('compareEvidenceDirs: behaviour flips withdraw the row instead of blocking, within budget', () => {
  // dshmarket@1.89.1 on 2026-12-30: canary read in one run, nothing in the other,
  // because its index fetch only worked once. The verdict was identical both times.
  const touched = { canary: { injected: 7, touched: 1, touched_paths: ['/tmp/home/.npmrc'], toolchain_touched_paths: [] } };
  const a = writeBatch([ev('dsh-a', '1.0.0', touched), ev('dsh-b', '1.0.0'), ev('dsh-c', '1.0.0'), ev('dsh-d', '1.0.0')]);
  const b = writeBatch([ev('dsh-a', '1.0.0'), ev('dsh-b', '1.0.0'), ev('dsh-c', '1.0.0'), ev('dsh-d', '1.0.0')]);
  const r = compareEvidenceDirs(a, b);
  assert.equal(r.hard_mismatches.length, 0, 'same verdict');
  assert.equal(r.unstable.length, 1);
  assert.deepEqual(r.unstable[0].fields.sort(), ['canary_touched', 'canary_touched_paths']);
  assert.equal(r.max_unstable, 2, '5% of 4 rows, floor of 2');
  assert.equal(r.ok, true, 'one withdrawn claim in a sample of four does not fail the run');
});

test('compareEvidenceDirs: too many unreproducible rows is an environment failure', () => {
  const rows = Array.from({ length: 8 }, (_, i) => `dsh-p${i}`);
  const touched = { canary: { injected: 7, touched: 1, touched_paths: ['/tmp/home/.npmrc'], toolchain_touched_paths: [] } };
  const a = writeBatch(rows.map((p) => ev(p, '1.0.0', touched)));
  const b = writeBatch(rows.map((p) => ev(p, '1.0.0')));
  const r = compareEvidenceDirs(a, b);
  assert.equal(r.unstable.length, 8);
  assert.equal(r.ok, false, 'if half the sample will not reproduce, the run is broken, not the plugins');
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

test('dataset build: a row the double-run could not reproduce loses its claims but keeps the observation', () => {
  const batch = tmpdir(), data = tmpdir();
  const touched = { canary: { injected: 7, touched: 1, touched_paths: ['/tmp/home/.npmrc'], toolchain_touched_paths: [] } };
  const rows = [ev('dsh-stable', '1.0.0'), ev('dsh-flaky', '1.0.0', touched)];
  rows.forEach((e, i) => fs.writeFileSync(path.join(batch, `f${i}.json`), JSON.stringify(e)));

  // First build: the run does not know yet.
  const first = buildDataset({ batchDir: batch, outDir: data, date: '2026-12-30', subset: 'test' });
  assert.equal(first.index.claims_withheld.count, 0);
  assert.equal(first.index.judgeable, 2);

  // repro compare writes the report into the date dir; rebuild applies it.
  fs.writeFileSync(path.join(data, '2026-12-30', 'repro-report.json'), JSON.stringify({
    ok: true,
    unstable: [{
      spec: 'dsh-flaky@1.0.0',
      fields: ['canary_touched', 'canary_touched_paths'],
      diffs: [
        { field: 'canary_touched', a: 1, b: 0 },
        { field: 'canary_touched_paths', a: ['/tmp/home/.npmrc'], b: [] },
      ],
    }],
  }, null, 2));
  const second = buildDataset({ batchDir: batch, outDir: data, date: '2026-12-30', subset: 'test' });
  const flaky = second.index.entries.find((e) => e.spec === 'dsh-flaky@1.0.0');
  assert.equal(flaky.claim_withheld, true);
  assert.equal(flaky.judgeable, false);
  assert.deepEqual(flaky.levels_reached, []);
  assert.equal(flaky.canary_touched, null, 'null, not 0: not established is not "did not"');
  assert.equal(flaky.not_covered_cause, 'unstable_between_runs');
  assert.equal(flaky.reproducibility.observed_on_first_run.canary_touched, 1, 'the withdrawn observation is kept');
  assert.equal(second.index.claims_withheld.count, 1);
  assert.deepEqual(second.index.claims_withheld.specs, ['dsh-flaky@1.0.0']);
  assert.equal(second.index.judgeable, 1, 'withheld rows do not count as judged');
  assert.deepEqual(second.index.packages_with_canary_touch, [], 'and their canary hit is not asserted');
  // The evidence file itself is untouched: raw observation preserved on disk.
  const raw = JSON.parse(fs.readFileSync(path.join(data, '2026-12-30', 'dsh-flaky_1.0.0.json'), 'utf8'));
  assert.equal(raw.canary.touched, 1);
});

test('compareEvidenceDirs: a level seen in only one run is cut back, not credited and not fatal', () => {
  // dsh-astro-plan@0.4.37 on 2026-12-30: L1 in one run, L1+L2 in the other. L2 is the
  // invoke phase, so this is the phase being flaky, not the package.
  const a = writeBatch([ev('dsh-a', '1.0.0'), ev('dsh-b', '1.0.0'), ev('dsh-c', '1.0.0')]);
  const b = writeBatch([
    ev('dsh-a', '1.0.0', { coverage: { judgeable: true, levels_reached: ['L0', 'L1'], unjudgeable_reason: null } }),
    ev('dsh-b', '1.0.0'),
    ev('dsh-c', '1.0.0'),
  ]);
  const r = compareEvidenceDirs(a, b);
  assert.equal(r.hard_mismatches.length, 0, 'a level shift is not a verdict flip');
  assert.equal(r.level_variance.length, 1);
  assert.deepEqual(r.level_variance[0].asserted, ['L0', 'L1']);
  assert.equal(r.ok, true);
});

test('dataset build: level variance is applied as the intersection, with both runs recorded', () => {
  const batch = tmpdir(), data = tmpdir();
  [ev('dsh-astro-plan', '0.4.37'), ev('dsh-steady', '1.0.0')].forEach((e, i) =>
    fs.writeFileSync(path.join(batch, `f${i}.json`), JSON.stringify(e)));
  buildDataset({ batchDir: batch, outDir: data, date: '2026-12-30', subset: 'test' });
  fs.writeFileSync(path.join(data, '2026-12-30', 'repro-report.json'), JSON.stringify({
    ok: true,
    unstable: [],
    level_variance: [{ spec: 'dsh-astro-plan@0.4.37', a: ['L0', 'L1', 'L2'], b: ['L0', 'L1'], asserted: ['L0', 'L1'] }],
  }, null, 2));
  const built = buildDataset({ batchDir: batch, outDir: data, date: '2026-12-30', subset: 'test' });
  const row = built.index.entries.find((e) => e.spec === 'dsh-astro-plan@0.4.37');
  assert.deepEqual(row.levels_reached, ['L0', 'L1'], 'the L2 seen once is not credited');
  assert.deepEqual(row.level_variance.run_a, ['L0', 'L1', 'L2']);
  assert.equal(row.claim_withheld, undefined, 'the row is still judged — the import worked both times');
  assert.equal(row.judgeable, true);
  assert.deepEqual(built.index.levels_cut_to_intersection.specs, ['dsh-astro-plan@0.4.37']);
  assert.equal(built.index.reached_L2, 1, 'only the row whose L2 both runs saw');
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
