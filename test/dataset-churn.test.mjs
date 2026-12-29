import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildDataset } from '../lib/dataset.mjs';

function ev(pkg, version, judgeable = true) {
  return {
    schema: 'dsh-observed/evidence@1', package: pkg, version, spec: `${pkg}@${version}`,
    generated_at: '2026-12-31T00:00:00.000Z', tarball_sha256: 'a'.repeat(64), host_profile: 'dsh@0.4.x',
    phases: [{ name: 'load', ran: true, exit: 0 }], observations: [],
    canary: { injected: 7, touched: 0, touched_paths: [], toolchain_touched_paths: [] },
    network: { attempts: [], execs: [] },
    coverage: { judgeable, levels_reached: judgeable ? ['L0', 'L1'] : [], unjudgeable_reason: judgeable ? null : 'x' },
    reproduce: `dsh-observed scan ${pkg}@${version}`,
  };
}
const write = (dir, rows) => rows.forEach((e, i) => fs.writeFileSync(path.join(dir, `f${i}.json`), JSON.stringify(e)));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-churn-'));

test('churn: a fresh selection shows up as added/removed, and the overlap rate is the comparable one', () => {
  const data = tmp();
  // Day 1: a, b, c all judgeable.
  const d1 = tmp();
  write(d1, [ev('a', '1.0.0'), ev('b', '1.0.0'), ev('c', '1.0.0')]);
  buildDataset({ batchDir: d1, outDir: data, date: '2026-12-30', subset: 'test' });

  // Day 2: a and b re-measured; c replaced by d; b's version bumped.
  const d2 = tmp();
  write(d2, [ev('a', '1.0.0'), ev('b', '1.1.0'), ev('d', '1.0.0', false)]);
  const built = buildDataset({ batchDir: d2, outDir: data, date: '2026-12-31', subset: 'test' });

  const c = built.index.churn;
  assert.equal(c.previous_date, '2026-12-30');
  assert.equal(c.total, 3);
  assert.equal(c.common, 1, 'only a@1.0.0 is the same spec string');
  assert.equal(c.added, 2);
  assert.equal(c.removed, 2);
  assert.equal(c.same_package_new_version, 1, 'b@1.1.0 is b again, under a new version');
  assert.equal(c.judgeable_rate_on_common.now, 1);
  assert.equal(c.judgeable_rate_on_common.previous, 1);
  assert.equal(c.judgeable_rate_on_common.count, 1);
});

test('churn: first dataset in a series reports null instead of inventing a baseline', () => {
  const data = tmp(), batch = tmp();
  write(batch, [ev('a', '1.0.0')]);
  const built = buildDataset({ batchDir: batch, outDir: data, date: '2026-12-30', subset: 'test' });
  assert.equal(built.index.churn, null);
});
