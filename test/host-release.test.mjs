// The host is a release, not a per-package pick.
//
// The first pin (lib/host-lock.mjs) resolved each @deepseek-ai package the first
// time a plugin asked for it, so the host depended on scan order, and the first
// asker's vintage was forced on everyone: the 2026-12-28 run dropped judgeable
// from 90.8% to 83.0% and inflated undeclared_host_dep from 42 to 109. These tests
// pin the replacement: one release, one map, and rows outside it get their own
// cause instead of being called undeclared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pinFromHostMap, resolveHostRelease, satisfies } from '../lib/host-release.mjs';

const fakeView = (table) => (args) => {
  const key = args[0];
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : null;
};

const view = fakeView({
  '@deepseek-ai/dsh@latest': '0.4.0-rc.1',
  '@deepseek-ai/dsh@0.4.0-rc.1': {
    'js-yaml': '^4.3.2',
    '@deepseek-ai/dsh-tools': '0.4.0-rc.1',
    '@deepseek-ai/dsh-session': '0.4.0-rc.1',
    '@deepseek-ai/cordis': '~4.3.0',
  },
  '@deepseek-ai/cordis@~4.3.0': ['4.3.0', '4.3.1', '4.4.0'],
});

test('a host release resolves every @deepseek-ai dependency to an exact version', () => {
  const r = resolveHostRelease('@deepseek-ai/dsh@latest', { view });
  assert.equal(r.host_version, '0.4.0-rc.1');
  assert.deepEqual(r.packages, {
    '@deepseek-ai/dsh-tools': '0.4.0-rc.1',
    '@deepseek-ai/dsh-session': '0.4.0-rc.1',
    '@deepseek-ai/cordis': '4.3.1', // tilde range resolved to the highest inside 4.3.x
  });
  assert.equal(r.packages['js-yaml'], undefined, 'third-party deps are not host packages');
  assert.equal(r.ranges['@deepseek-ai/cordis'], '~4.3.0', 'the range the release asked for is kept');
});

test('a package that is not a host release is refused, not silently half-filled', () => {
  const notHost = fakeView({ 'left-pad@latest': '1.3.0', 'left-pad@1.3.0': { 'is-number': '^7.0.0' } });
  assert.throws(() => resolveHostRelease('left-pad@latest', { view: notHost }), /not a host release/);
});

test('satisfies handles the shapes plugins actually declare', () => {
  assert.equal(satisfies('0.4.0-rc.1', '^0.4.0'), 'yes');
  assert.equal(satisfies('0.4.0-rc.1', '^0.2.0'), 'no');
  assert.equal(satisfies('0.2.7', '^0.2.0'), 'yes');
  assert.equal(satisfies('0.3.0', '^0.2.0'), 'no', '^0.x is minor-locked');
  assert.equal(satisfies('1.4.2', '^1.2.0'), 'yes');
  assert.equal(satisfies('2.0.0', '^1.2.0'), 'no');
  assert.equal(satisfies('4.3.1', '~4.3.0'), 'yes');
  assert.equal(satisfies('4.4.0', '~4.3.0'), 'no');
  assert.equal(satisfies('0.4.0-rc.1', '>=0.4.0-rc.1'), 'yes');
  assert.equal(satisfies('0.4.0-rc.1', '0.4.0-rc.1'), 'yes');
  assert.equal(satisfies('0.4.0', '0.4.0-rc.1'), 'no');
  assert.equal(satisfies('0.4.0-rc.1', '^0.2.0 || ^0.4.0'), 'yes');
  assert.equal(satisfies('0.4.0-rc.1', '*'), 'yes');
  assert.equal(satisfies('0.4.0-rc.1', 'workspace:*'), 'unknown', 'unknown must not become a finding');
});

test('pinning is order-free: the map decides, not who asked first', () => {
  const host = { packages: { '@deepseek-ai/dsh-tools': '0.4.0-rc.1' }, digest: 'x' };
  const a = pinFromHostMap('@deepseek-ai/dsh-tools@^0.2.0', host);
  const b = pinFromHostMap('@deepseek-ai/dsh-tools@^0.4.0', host);
  assert.equal(a.spec, '@deepseek-ai/dsh-tools@0.4.0-rc.1');
  assert.equal(b.spec, '@deepseek-ai/dsh-tools@0.4.0-rc.1');
  assert.equal(a.out_of_range, true, 'the ^0.2.0 plugin is outside this host release');
  assert.equal(b.out_of_range, false);
});

test('a host package missing from the release keeps the plugin’s own range', () => {
  const host = { packages: { '@deepseek-ai/dsh-tools': '0.4.0-rc.1' }, digest: 'x' };
  const p = pinFromHostMap('@deepseek-ai/dsh-schedule@^0.2.0', host);
  assert.equal(p.pinned, false);
  assert.equal(p.spec, '@deepseek-ai/dsh-schedule@^0.2.0');
  assert.equal(p.out_of_range, false, 'absent is not out of range');
});

test('non-host packages are never pinned by the release', () => {
  const host = { packages: { '@deepseek-ai/dsh-tools': '0.4.0-rc.1' }, digest: 'x' };
  assert.equal(pinFromHostMap('yaml@^2.0.0', host).pinned, false);
  assert.equal(pinFromHostMap('yaml@^2.0.0', host).spec, 'yaml@^2.0.0');
});
