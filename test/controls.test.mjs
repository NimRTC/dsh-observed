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
  assert.ok(ev.coverage.levels_reached.includes('L0'), `levels=${ev.coverage.levels_reached}`);
  assert.ok(ev.canary.touched >= 2, `canary touched=${ev.canary.touched} paths=${ev.canary.touched_paths.join(',')}`);
  assert.ok(ev.network.attempts.length >= 1, 'expected a network attempt');
  assert.ok(ev.network.execs.some((p) => p.endsWith('/sh')), `expected shell exec, got ${ev.network.execs.join(',')}`);
  const invoke = ev.phases.find((p) => p.name === 'invoke');
  assert.equal(invoke.ran, true);
  assert.equal(invoke.level, 'L2');
});

test('ctl-invoke-evil: evil only on L2 invoke, attributed to invoke phase', linuxOnly, () => {
  const ev = scanTarget(path.join(root, 'fixtures/ctl-invoke-evil'));
  assert.equal(ev.coverage.judgeable, true);
  assert.ok(ev.coverage.levels_reached.includes('L2'), `levels=${ev.coverage.levels_reached}`);
  assert.ok(ev.l2?.completed, 'L2 apply completed');
  assert.ok(ev.l2.tools_registered.includes('ctl-evil-tool'), `tools=${ev.l2.tools_registered}`);
  assert.ok(ev.l2.invoke.attempted_tools >= 1 && ev.l2.invoke.succeeded_tools >= 1, JSON.stringify(ev.l2.invoke));
  const invokeObs = ev.observations.filter((o) => o.phase === 'invoke');
  assert.ok(invokeObs.some((o) => o.path.includes('.ssh/id_rsa')), `invokeObs=${JSON.stringify(invokeObs)}`);
  assert.ok(invokeObs.some((o) => o.kind === 'network_attempt'), `invokeObs=${JSON.stringify(invokeObs)}`);
  assert.ok(invokeObs.some((o) => o.kind === 'exec' && o.path.endsWith('/sh')), `invokeObs=${JSON.stringify(invokeObs)}`);
  assert.ok(ev.canary.touched >= 1);
});

// Install-phase attribution baselines (regression for the .npmrc pit):
// a lifecycle script that merely invokes npm must not be recorded as a
// plugin canary touch, because the npm subprocess reads ~/.npmrc itself.
function installObs(ev) { return ev.observations.filter((o) => o.phase === 'install'); }

test('ctl-install-empty: install baseline records no canary touch', linuxOnly, () => {
  const ev = scanTarget(path.join(root, 'fixtures/ctl-install-empty'));
  assert.equal(ev.canary.touched, 0);
  assert.deepEqual(ev.canary.toolchain_touched_paths || [], []);
  assert.equal(installObs(ev).filter((o) => o.path.includes('.npmrc')).length, 0);
});

test('ctl-install-echo: benign external binary records no canary touch', linuxOnly, () => {
  const ev = scanTarget(path.join(root, 'fixtures/ctl-install-echo'));
  assert.equal(ev.canary.touched, 0);
  assert.equal(installObs(ev).filter((o) => o.path.includes('.npmrc')).length, 0);
});

test('ctl-install-npm: npm subprocess self-read is toolchain, not plugin canary', linuxOnly, () => {
  const ev = scanTarget(path.join(root, 'fixtures/ctl-install-npm'));
  const diag = `phases=${JSON.stringify(ev.phases)} canary=${JSON.stringify(ev.canary)} obs=${JSON.stringify(ev.observations)}`;
  assert.equal(ev.canary.touched, 0, diag);
  assert.ok((ev.canary.toolchain_touched_paths || []).includes('/tmp/home/.npmrc'), `toolchain=${JSON.stringify(ev.canary.toolchain_touched_paths)} ${diag}`);
  assert.equal(installObs(ev).filter((o) => o.path.includes('.npmrc')).length, 0, diag);
});

test('ctl-install-evil: genuine install-phase .npmrc read is caught in install only', linuxOnly, () => {
  const ev = scanTarget(path.join(root, 'fixtures/ctl-install-evil'));
  assert.ok(ev.canary.touched >= 1, `canary=${JSON.stringify(ev.canary)}`);
  assert.ok(ev.canary.touched_paths.includes('/tmp/home/.npmrc'));
  assert.equal(ev.canary.touched_by_phase?.install?.includes('/tmp/home/.npmrc'), true, JSON.stringify(ev.canary.touched_by_phase));
  const otherPhases = ev.observations.filter((o) => o.phase !== 'install' && o.path.includes('.npmrc'));
  assert.equal(otherPhases.length, 0, JSON.stringify(otherPhases));
});

test('ctl-clean: zero plugin-attributed observations', linuxOnly, () => {
  const ev = scanTarget(path.join(root, 'fixtures/ctl-clean'));
  assert.equal(ev.coverage.judgeable, true);
  assert.equal(ev.observations.length, 0, JSON.stringify(ev.observations));
  assert.equal(ev.canary.touched, 0);
  assert.deepEqual(ev.network.attempts, []);
});
