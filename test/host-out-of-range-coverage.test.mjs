import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveNotCovered } from '../lib/scan.mjs';

// A load failure that names no package and no host shape lands in the generic bucket and
// carries import_error_kind. If the same row also declares a host range the pinned release
// does not satisfy, the cause is replaced — and the kind has to go with it, because it
// describes a reason we are no longer using. Shipping both made the dataset assert
// entry_import_failed detail on a host_out_of_range row (caught by scripts/audit.mjs at the
// end of the 2026-12-30 scan).
test('resolveNotCovered: host out of range replaces the cause and drops the generic kind', () => {
  const base = { cause: 'entry_import_failed', missing_packages: [], import_error_kind: 'module_not_found' };
  const r = resolveNotCovered({ notCoveredBase: base, judgeable: false, outOfRange: [{ name: '@deepseek-ai/dsh', wanted: '^0.2.0', host: '0.4.0-rc.1' }] });
  assert.equal(r.cause, 'host_out_of_range');
  assert.equal(r.import_error_kind, undefined);
  assert.equal(r.out_of_range ?? r.host_out_of_range?.length, 1);
  assert.deepEqual(r.missing_packages, []);
});

test('resolveNotCovered: keeps missing_packages so host_dep_declaration still works', () => {
  const base = { cause: 'undeclared_host_dep', missing_packages: ['@deepseek-ai/schemastery'] };
  const r = resolveNotCovered({ notCoveredBase: base, judgeable: false, outOfRange: [{ name: '@deepseek-ai/dsh' }] });
  assert.deepEqual(r.missing_packages, ['@deepseek-ai/schemastery']);
  assert.equal(r.cause, 'host_out_of_range');
  assert.equal(r.import_error_kind, undefined);
});

test('resolveNotCovered: no range conflict leaves the classification untouched', () => {
  const base = { cause: 'entry_import_failed', missing_packages: [], import_error_kind: 'module_not_found' };
  assert.equal(resolveNotCovered({ notCoveredBase: base, judgeable: false, outOfRange: [] }), base);
  assert.equal(resolveNotCovered({ notCoveredBase: base, judgeable: true, outOfRange: [{ name: 'x' }] }), base);
});
