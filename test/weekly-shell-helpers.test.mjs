import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cohortSpecs, catalogSnapshotDate, markSelectionReused } from '../lib/dataset.mjs';

// These three used to be inline node -e programs in weekly.sh. One of them (require() with a
// relative path) killed a finished 100-minute run and no test could reach it; the shell now
// calls these instead, so the logic is exercised here in milliseconds.

test('cohortSpecs returns the spec strings in order and refuses an empty list', () => {
  assert.deepEqual(cohortSpecs({ specs: ['a@1.0.0', 'b@2.0.0'] }), ['a@1.0.0', 'b@2.0.0']);
  assert.deepEqual(cohortSpecs({ specs: ['a@1', '  ', null, 'b@2'] }), ['a@1', 'b@2']);
  assert.throws(() => cohortSpecs({ specs: [] }), /no specs/);
  assert.throws(() => cohortSpecs({}), /no specs/);
});

test('cohortSpecs reads the published 2026-12-29 selection unchanged', () => {
  const sel = JSON.parse(fs.readFileSync('data/2026-12-29/selection.json', 'utf8'));
  const specs = cohortSpecs(sel);
  assert.equal(specs.length, 1000);
  assert.equal(new Set(specs).size, 1000);
  assert.match(specs[0], /^[^@]+(@[^@]+)?@\d/);
});

test('catalogSnapshotDate takes the date the catalog claims, or nothing', () => {
  assert.equal(catalogSnapshotDate({ updated: '2026-12-27' }), '2026-12-27');
  assert.equal(catalogSnapshotDate({ generated_at: '2026-12-24T10:00:00Z' }), '2026-12-24');
  assert.equal(catalogSnapshotDate({}), '');
  assert.equal(catalogSnapshotDate({ updated: 'yesterday' }), '');
});

test('markSelectionReused records where the cohort came from without touching specs', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-reuse-'));
  const file = path.join(dir, 'selection.json');
  fs.writeFileSync(file, JSON.stringify({ specs: ['a@1.0.0'], catalog: { updated: '2026-12-26' } }));
  markSelectionReused(file, '2026-12-29');
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(after.reused_from, '2026-12-29');
  assert.deepEqual(after.specs, ['a@1.0.0']);
  assert.equal(after.catalog.updated, '2026-12-26');
});
