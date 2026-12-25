// Lifecycle tests (DATASET.md immutability): retracted rows leave every
// count/axis/allowlist but stay listed; superseded rows stay in their dated
// board with a pointer. Evidence bytes are never rewritten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDataset } from '../lib/dataset.mjs';
import { supersedeRow, retractRow, restoreRow, autoSupersede, listLifecycle } from '../lib/lifecycle.mjs';
import { buildLeaderboard } from '../lib/leaderboard.mjs';
import { buildAllowlist } from '../lib/allowlist.mjs';

function ev(pkg, version, over = {}) {
  const base = {
    schema: 'dsh-observed/evidence@1', package: pkg, version, spec: `${pkg}@${version}`,
    generated_at: '2026-12-25T00:00:00.000Z', tarball_sha256: 'abc', host_profile: 'dsh@0.2.x',
    phases: [{ name: 'load', ran: true, exit: 0 }], observations: [],
    canary: { injected: 7, touched: 0, touched_paths: [] },
    network: { attempts: [], execs: [] },
    coverage: { judgeable: true, levels_reached: ['L0', 'L1', 'L2'], unjudgeable_reason: null },
    reproduce: `dsh-observed scan ${pkg}@${version}`,
  };
  return { ...base, ...over };
}
function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-obs-lc-')); }
function setupTwoDates() {
  const data = tmpdir();
  for (const [date, pkgs] of [
    ['2026-12-25', [ev('dsh-a', '1.0.0'), ev('dsh-b', '1.0.0')]],
    ['2026-12-26', [ev('dsh-a', '1.0.0'), ev('dsh-b', '1.0.0'), ev('dsh-b', '1.0.1')]],
  ]) {
    const batch = tmpdir();
    pkgs.forEach((e, i) => fs.writeFileSync(path.join(batch, `f${i}.json`), JSON.stringify(e)));
    buildDataset({ batchDir: batch, outDir: data, date, subset: 'test' });
  }
  return data;
}
const readIndex = (data, date) => JSON.parse(fs.readFileSync(path.join(data, date, 'index.json'), 'utf8'));

test('retract requires a reason and leaves evidence bytes untouched', () => {
  const data = setupTwoDates();
  const before = fs.readFileSync(path.join(data, '2026-12-25', readIndex(data, '2026-12-25').entries[0].file), 'utf8');
  assert.throws(() => retractRow({ dataDir: data, date: '2026-12-25', spec: 'dsh-a@1.0.0', reason: '  ' }), /reason required/);
  const entry = retractRow({ dataDir: data, date: '2026-12-25', spec: 'dsh-a@1.0.0', reason: 'control fixture mismatch' });
  assert.equal(entry.lifecycle.status, 'retracted');
  assert.equal(fs.readFileSync(path.join(data, '2026-12-25', entry.file), 'utf8'), before);
});

test('retracted rows leave leaderboard counts/axes/allowlist but stay listed', () => {
  const data = setupTwoDates();
  retractRow({ dataDir: data, date: '2026-12-25', spec: 'dsh-a@1.0.0', reason: 'bad run' });
  const lb = buildLeaderboard({ dataDir: data, date: '2026-12-25' });
  assert.equal(lb.summary.total, 1);
  assert.equal(lb.summary.judgeable, 1);
  assert.equal(lb.summary.retracted_count, 1);
  assert.equal(lb.summary.retracted[0].spec, 'dsh-a@1.0.0');
  assert.equal(lb.axes.coverage.length, 1);
  assert.equal(lb.axes.coverage[0].spec, 'dsh-b@1.0.0');

  const a = buildAllowlist({ dataDir: data, date: '2026-12-25' });
  assert.equal(a.total, 1);
  assert.equal(a.retracted_count, 1);
  assert.equal(a.retracted[0].spec, 'dsh-a@1.0.0');
  assert.ok(!a.included.some((r) => r.spec === 'dsh-a@1.0.0'));

  // restore brings the row back into evidence
  restoreRow({ dataDir: data, date: '2026-12-25', spec: 'dsh-a@1.0.0' });
  assert.equal(buildLeaderboard({ dataDir: data, date: '2026-12-25' }).summary.total, 2);
});

test('supersede points the old row at a verified newer row; retracted cannot be superseded', () => {
  const data = setupTwoDates();
  const entry = supersedeRow({ dataDir: data, date: '2026-12-25', spec: 'dsh-a@1.0.0', byDate: '2026-12-26' });
  assert.equal(entry.lifecycle.status, 'superseded');
  assert.deepEqual(entry.lifecycle.superseded_by, { date: '2026-12-26', file: entry.file, spec: 'dsh-a@1.0.0' });
  // superseded rows remain in the dated board as a historical record
  const lb = buildLeaderboard({ dataDir: data, date: '2026-12-25' });
  assert.equal(lb.summary.total, 2);
  assert.equal(lb.summary.superseded_count, 1);
  assert.equal(lb.axes.coverage.find((r) => r.spec === 'dsh-a@1.0.0').lifecycle.status, 'superseded');

  retractRow({ dataDir: data, date: '2026-12-25', spec: 'dsh-b@1.0.0', reason: 'bad run' });
  assert.throws(() => supersedeRow({ dataDir: data, date: '2026-12-25', spec: 'dsh-b@1.0.0', byDate: '2026-12-26' }), /retracted/);
  assert.throws(() => supersedeRow({ dataDir: data, date: '2026-12-25', spec: 'dsh-a@9.9.9', byDate: '2026-12-26' }), /not found/);
});

test('auto-supersede stamps matching specs, skips retracted, reports unmatched', () => {
  const data = setupTwoDates();
  retractRow({ dataDir: data, date: '2026-12-25', spec: 'dsh-b@1.0.0', reason: 'bad run' });
  const r = autoSupersede({ dataDir: data, date: '2026-12-25', byDate: '2026-12-26' });
  assert.equal(r.superseded, 1); // only dsh-a@1.0.0 exists in both (dsh-b@1.0.0 was retracted and its successor is 1.0.1)
  assert.deepEqual(r.skipped_retracted, ['dsh-b@1.0.0']);
  assert.equal(r.unmatched_count, 0);
  const listed = listLifecycle({ dataDir: data, date: '2026-12-25' });
  assert.equal(listed.length, 2);
  assert.ok(listed.some((x) => x.lifecycle.status === 'superseded'));
  assert.ok(listed.some((x) => x.lifecycle.status === 'retracted'));
});
