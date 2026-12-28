// The host half of a scan is a floating npm range. Until 2026-12-30 every scan
// process resolved @deepseek-ai/* fresh, so a host published mid-week changed what
// "the host" meant: on 2026-12-28 thirteen rows flipped verdict on byte-identical
// tarballs, and the same drift hard-failed that night's double-run repro gate.
// These tests pin the behaviour that fixes it: one resolution per run, reused by
// every later process, and nothing happens at all when no lock is configured.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compareVersions, digestOf, isHostPackage, mergeHostPins, pinHostSpec, readHostLock, splitSpec } from '../lib/host-lock.mjs';

const tmpLock = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hostlock-')), 'host-lock.jsonl');

test('splitSpec keeps scoped names whole', () => {
  assert.deepEqual(splitSpec('@deepseek-ai/dsh-tools@^0.2.0'), { name: '@deepseek-ai/dsh-tools', range: '^0.2.0' });
  assert.deepEqual(splitSpec('@deepseek-ai/dsh-tools'), { name: '@deepseek-ai/dsh-tools', range: '' });
});

test('only @deepseek-ai packages count as host', () => {
  assert.equal(isHostPackage('@deepseek-ai/dsh-session'), true);
  assert.equal(isHostPackage('@lukstei/dsh-scratch-dir'), false);
  assert.equal(isHostPackage('yaml'), false);
});

test('compareVersions orders releases and prereleases', () => {
  assert.equal(compareVersions('0.2.9', '0.2.10') < 0, true);
  assert.equal(compareVersions('0.2.10', '0.2.9') > 0, true);
  assert.equal(compareVersions('0.3.0-rc.1', '0.3.0') < 0, true);
});

test('no lock file configured means the spec comes back untouched', () => {
  const r = pinHostSpec('@deepseek-ai/dsh-tools@^0.2.0', { file: null, resolve: () => '9.9.9' });
  assert.equal(r.pinned, false);
  assert.equal(r.spec, '@deepseek-ai/dsh-tools@^0.2.0');
});

test('non-host packages are never pinned', () => {
  const file = tmpLock();
  const r = pinHostSpec('yaml@^2.0.0', { file, resolve: () => '2.5.0' });
  assert.equal(r.pinned, false);
  assert.equal(r.spec, 'yaml@^2.0.0');
  assert.equal(fs.existsSync(file), false);
});

test('first resolution wins and later processes reuse it without hitting npm', () => {
  const file = tmpLock();
  let calls = 0;
  const first = pinHostSpec('@deepseek-ai/dsh-tools@^0.2.0', { file, resolve: (n) => { calls++; return n === '@deepseek-ai/dsh-tools' ? '0.2.7' : null; } });
  assert.equal(first.spec, '@deepseek-ai/dsh-tools@0.2.7');
  assert.equal(first.pinned, true);

  // A second scan process asks for a different range; it must still get 0.2.7.
  const second = pinHostSpec('@deepseek-ai/dsh-tools@>=0.1.0', { file, resolve: () => { calls++; return '0.2.9'; } });
  assert.equal(second.spec, '@deepseek-ai/dsh-tools@0.2.7');
  assert.equal(second.version, '0.2.7');
  assert.equal(calls, 1, 'the second call must not re-resolve');
  assert.equal(second.range, '>=0.1.0', 'the range the row asked for is still reported');
});

test('a name npm cannot resolve leaves the original spec in place', () => {
  const file = tmpLock();
  const r = pinHostSpec('@deepseek-ai/nope@^1.0.0', { file, resolve: () => null });
  assert.equal(r.pinned, false);
  assert.equal(r.spec, '@deepseek-ai/nope@^1.0.0');
  assert.deepEqual(readHostLock(file).packages, {});
});

test('lock is append-only and first mention of a name wins', () => {
  const file = tmpLock();
  pinHostSpec('@deepseek-ai/dsh-llm@^0.2.0', { file, resolve: () => '0.2.3' });
  // Simulate a racing writer appending a different version for the same name.
  fs.appendFileSync(file, `${JSON.stringify({ name: '@deepseek-ai/dsh-llm', range: '^0.2.0', version: '0.2.5' })}\n`);
  const lock = readHostLock(file);
  assert.equal(lock.packages['@deepseek-ai/dsh-llm'], '0.2.3');
  assert.equal(lock.digest, digestOf({ '@deepseek-ai/dsh-llm': '0.2.3' }));
  // And a later scan still pins to the first entry.
  assert.equal(pinHostSpec('@deepseek-ai/dsh-llm@*', { file, resolve: () => '9.9.9' }).spec, '@deepseek-ai/dsh-llm@0.2.3');
});

test('digest is stable across key order and changes with any version', () => {
  const a = digestOf({ '@deepseek-ai/b': '1.0.0', '@deepseek-ai/a': '2.0.0' });
  const b = digestOf({ '@deepseek-ai/a': '2.0.0', '@deepseek-ai/b': '1.0.0' });
  assert.equal(a, b);
  assert.notEqual(a, digestOf({ '@deepseek-ai/a': '2.0.1', '@deepseek-ai/b': '1.0.0' }));
});

test('mergeHostPins unions row pins into one run record', () => {
  const merged = mergeHostPins([
    { packages: { '@deepseek-ai/a': '1.0.0' }, ranges: { '@deepseek-ai/a': '^1.0.0' } },
    { packages: { '@deepseek-ai/b': '2.0.0' }, ranges: { '@deepseek-ai/b': '^2.0.0' } },
    { packages: { '@deepseek-ai/a': '1.0.0' }, ranges: { '@deepseek-ai/a': '>=1' } },
  ]);
  assert.deepEqual(merged.packages, { '@deepseek-ai/a': '1.0.0', '@deepseek-ai/b': '2.0.0' });
  assert.equal(merged.ranges['@deepseek-ai/a'], '^1.0.0');
  assert.equal(merged.digest, digestOf(merged.packages));
});

test('an empty or missing lock reads as "not pinned" rather than throwing', () => {
  assert.deepEqual(readHostLock(null).packages, {});
  assert.equal(readHostLock(path.join(os.tmpdir(), 'definitely-not-here-xyz.jsonl')).digest, null);
});
