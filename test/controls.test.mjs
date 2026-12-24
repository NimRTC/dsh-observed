// Control experiments: ctl-evil MUST be caught, ctl-clean MUST be zero.
// These are the project's only quality red line (DESIGN §4.3): if they fail,
// no dataset may be published. Requires Linux (bwrap+strace); skipped elsewhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanTarget } from '../lib/scan.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const linuxOnly = process.platform === 'linux' ? {} : { skip: 'sandbox requires Linux (WSL)' };

test('ctl-evil: canary reads + network + exec observed', linuxOnly, () => {
  const ev = scanTarget(path.join(root, 'fixtures/ctl-evil'));
  assert.equal(ev.schema, 'dsh-observed/evidence@1');
  assert.deepEqual(ev.phases.map((p) => p.name), ['install', 'load', 'register', 'preload', 'invoke']);
  assert.equal(ev.coverage.judgeable, true);
  assert.deepEqual(ev.coverage.levels_reached, ['L0']);
  assert.ok(ev.canary.touched >= 2, `canary touched=${ev.canary.touched} paths=${ev.canary.touched_paths.join(',')}`);
  assert.ok(ev.network.attempts.length >= 1, 'expected a network attempt');
  assert.ok(ev.network.execs.some((p) => p.endsWith('/sh')), `expected shell exec, got ${ev.network.execs.join(',')}`);
  const invoke = ev.phases.find((p) => p.name === 'invoke');
  assert.equal(invoke.ran, false);
  assert.match(invoke.reason, /L2/);
});

test('ctl-clean: zero plugin-attributed observations', linuxOnly, () => {
  const ev = scanTarget(path.join(root, 'fixtures/ctl-clean'));
  assert.equal(ev.coverage.judgeable, true);
  assert.equal(ev.observations.length, 0, JSON.stringify(ev.observations));
  assert.equal(ev.canary.touched, 0);
  assert.deepEqual(ev.network.attempts, []);
});
