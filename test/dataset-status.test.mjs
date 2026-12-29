import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datasetStatus, formatDatasetStatus } from '../lib/dataset.mjs';
import { readDatasetIndex } from '../lib/dataset.mjs';

const index = {
  date: '2026-12-30',
  total: 1000,
  judgeable: 899,
  judgeable_rate: 0.899,
  reached_L1: 701,
  reached_L2: 693,
  claims_withheld: { count: 2, specs: ['dsh-budget@0.4.41', 'dsh-token-cost-budget-limit-tokenlid@0.1.20'] },
  levels_cut_to_intersection: { count: 1, specs: ['dsh-astro-plan@0.4.37'] },
  churn: { previous_date: '2026-12-29', common: 1000, added: 0, removed: 0, judgeable_rate_on_common: { now: 0.899, previous: 0.908, count: 1000 } },
};

test('datasetStatus carries what the pipeline prints, and nothing invented', () => {
  const s = datasetStatus(index);
  assert.equal(s.total, 1000);
  assert.equal(s.judgeable, 899);
  assert.deepEqual(s.claims_withheld.specs, ['dsh-budget@0.4.41', 'dsh-token-cost-budget-limit-tokenlid@0.1.20']);
  assert.equal(s.levels_cut_to_intersection.count, 1);
  assert.equal(s.churn.previous_date, '2026-12-29');
});

test('datasetStatus tolerates a dataset that predates these fields', () => {
  const s = datasetStatus({ date: '2026-12-26', total: 132, judgeable: 117 });
  assert.equal(s.claims_withheld.count, 0);
  assert.equal(s.levels_cut_to_intersection.count, 0);
  assert.equal(s.churn, null);
  const text = formatDatasetStatus(s);
  assert.match(text, /claims withheld: 0/);
});

test('formatDatasetStatus names the rows it refused to claim on', () => {
  const text = formatDatasetStatus(datasetStatus(index));
  assert.match(text, /dsh-budget@0\.4\.41/);
  assert.match(text, /levels cut to intersection: 1 \(dsh-astro-plan@0\.4\.37\)/);
  assert.match(text, /vs 2026-12-29: 1000\/1000 rows re-measured/);
  assert.match(text, /89\.9% now vs 90\.8% then/);
});

test('datasetStatus reads the published 2026-12-29 index unchanged', () => {
  const real = readDatasetIndex('data', '2026-12-29');
  const s = datasetStatus(real);
  assert.equal(s.total, 1000);
  assert.equal(s.judgeable, 908);
  assert.equal(s.claims_withheld.count, 0);
});
