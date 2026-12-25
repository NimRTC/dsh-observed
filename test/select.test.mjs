// Selection rule tests. Pure functions, no sandbox, no network: these run anywhere Node runs.
// The point is not coverage theatre — each case below is a way the published subset could
// silently misrepresent "top 200", which is exactly what the dataset must not do.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  declaredFlags,
  downloadsOf,
  isExactVersion,
  normalizeCatalog,
  selectStrata,
  buildSelection,
  renderSpecFile,
  parseSpecFile,
  SELECTION_SCHEMA,
} from '../lib/select.mjs';

const p = (npm, version, downloads, extra = {}) => ({ npm, version, downloadsNpm: downloads, ...extra });

test('isExactVersion rejects anything that cannot be pinned', () => {
  for (const v of ['1.2.3', '0.0.1-alpha.2', 'v2.0.0', '1.2']) assert.equal(isExactVersion(v), true, v);
  for (const v of ['^1.2.3', '~1.2.3', '>=1.0.0', '1.x', '*', 'latest', '1.0.0 || 2.0.0', '', '  ', null, 42]) {
    assert.equal(isExactVersion(v), false, String(v));
  }
});

test('declaredFlags reads catalog metadata only', () => {
  assert.deepEqual(declaredFlags({ capabilityRedLines: ['reads credentials/secrets', 'network access'] }), { credentials: true, network: true });
  assert.deepEqual(declaredFlags({ capabilities: ['credential-read'] }), { credentials: true, network: false });
  assert.deepEqual(declaredFlags({ capabilities: ['network'] }), { credentials: false, network: true });
  assert.deepEqual(declaredFlags({}), { credentials: false, network: false });
  assert.deepEqual(declaredFlags(null), { credentials: false, network: false });
});

test('downloadsOf never returns NaN or negative (sort stability depends on it)', () => {
  assert.equal(downloadsOf({ downloadsNpm: 12 }), 12);
  assert.equal(downloadsOf({ downloads: '7' }), 7);
  assert.equal(downloadsOf({ downloadsNpm: 'n/a', downloads: 3 }), 3);
  assert.equal(downloadsOf({ downloadsNpm: -1 }), 0);
  assert.equal(downloadsOf({}), 0);
});

test('normalizeCatalog records why packages were dropped instead of dropping them silently', () => {
  const { candidates, reasons } = normalizeCatalog([
    p('a', '1.0.0', 10),
    p('b', '^2.0.0', 9),          // ranged version
    p(null, '1.0.0', 8),          // no name
    p('c', '', 7),                // no version
    p('d', '1.0.0', 6),
    p('d', '1.0.1', 9),           // duplicate name, higher downloads wins
    p('e', '1.0.0', 5),
  ], { exclude: ['e'] });

  assert.deepEqual(candidates.map((c) => c.spec).sort(), ['a@1.0.0', 'd@1.0.1']);
  assert.equal(reasons.not_exact_version, 1);
  assert.equal(reasons.no_name, 1);
  assert.equal(reasons.no_version, 1);
  assert.equal(reasons.duplicate_name, 1);
  assert.equal(reasons.excluded_by_list, 1);
});

test('duplicate names collapse deterministically by downloads, then version', () => {
  const same = normalizeCatalog([p('x', '1.0.0', 4), p('x', '1.0.1', 4)]).candidates;
  assert.equal(same.length, 1);
  assert.equal(same[0].version, '1.0.1');
});

test('strata are disjoint and redline is allocated first', () => {
  const plugins = [
    p('cred1', '1.0.0', 100, { capabilities: ['credential-read', 'network'] }),
    p('cred2', '1.0.0', 90, { capabilities: ['credential-read', 'network'] }),
    p('plain1', '1.0.0', 500),
    p('plain2', '1.0.0', 400),
    p('plain3', '1.0.0', 300),
  ];
  const { candidates } = normalizeCatalog(plugins);
  const { redline, popular } = selectStrata(candidates, { total: 4, redlineQuota: 2 });

  assert.deepEqual(redline.map((c) => c.package), ['cred1', 'cred2']);
  assert.deepEqual(popular.map((c) => c.package), ['plain1', 'plain2']);
  const overlap = redline.filter((r) => popular.some((q) => q.package === r.package));
  assert.equal(overlap.length, 0);
});

test('a credential+network package never appears twice, even when it is also the most downloaded', () => {
  const plugins = [
    p('both', '1.0.0', 999, { capabilities: ['credential-read', 'network'] }),
    p('plain', '1.0.0', 1),
  ];
  const sel = buildSelection(plugins, { total: 5, redlineQuota: 2 });
  assert.equal(sel.specs.filter((s) => s.startsWith('both@')).length, 1);
  assert.equal(sel.strata.redline[0].spec, 'both@1.0.0');
});

test('quota is respected and shortfall is reported, not padded', () => {
  const plugins = Array.from({ length: 5 }, (_, i) => p(`pkg${i}`, '1.0.0', 100 - i));
  const sel = buildSelection(plugins, { total: 50, redlineQuota: 10 });
  assert.equal(sel.counts.selected, 5);
  assert.equal(sel.counts.short_of_quota, true);
  assert.equal(sel.counts.selected, sel.specs.length);
});

test('selection is deterministic: input order does not change the list', () => {
  const plugins = [
    p('a', '1.0.0', 10), p('b', '1.0.0', 10), p('c', '1.0.0', 30),
    p('d', '1.0.0', 30, { capabilities: ['credential-read', 'network'] }),
  ];
  const forward = buildSelection(plugins, { total: 3, redlineQuota: 1 });
  const backward = buildSelection([...plugins].reverse(), { total: 3, redlineQuota: 1 });
  assert.deepEqual(forward.specs, backward.specs);
  // tie at 30 downloads breaks by name, and the redline slot is taken before popularity
  assert.deepEqual(forward.strata.redline.map((c) => c.package), ['d']);
  assert.deepEqual(forward.strata.popular.map((c) => c.package), ['c', 'a']);
});

test('declared version is pinned in the spec, never a range', () => {
  const sel = buildSelection([p('a', '^1.0.0', 10), p('b', '2.3.4', 9)], { total: 10 });
  assert.deepEqual(sel.specs, ['b@2.3.4']);
});

test('rendered spec file is machine-consumable and self-describing', () => {
  const sel = buildSelection([p('a', '1.0.0', 10)], { total: 3, redlineQuota: 1, catalog: { name: 'cat', updated: '2026-12-25T00:00:00Z', count: 1 } });
  const text = renderSpecFile(sel);
  assert.match(text, /selection@1/);
  assert.match(text, /stratum popular/);
  assert.match(text, /not a risk level/i);
  assert.deepEqual(parseSpecFile(text), ['a@1.0.0']);
  assert.equal(sel.schema, SELECTION_SCHEMA);
});

test('exclusion by spec list is honoured and counted', () => {
  const sel = buildSelection([p('keep', '1.0.0', 10), p('drop', '1.0.0', 20)], { total: 10, exclude: ['drop'] });
  assert.deepEqual(sel.specs, ['keep@1.0.0']);
  assert.equal(sel.counts.excluded.excluded_by_list, 1);
  assert.deepEqual(sel.rule.exclude_list, ['drop']);
});

// Retrofitting an already-scanned selection must not invent a second stratum: previous-version
// rows belong to packages that are already selected, and a stratum is a package-level rule.
test('selection-record retrofit keeps one stratum and files pairs under secondary', async () => {
  const { buildSelectionRecord, SELECTION_SCHEMA: REC_SCHEMA } = await import('../scripts/selection-record.mjs');
  const rec = buildSelectionRecord({
    meta: { catalog_name: 'cat', catalog_updated: '2026-12-23', total_candidates: 10, npm_candidates: 8, specs: [{ spec: 'a@1.0.0' }, { spec: '@s/b@2.0.0' }] },
    stratum: 'redline',
    rule: 'top 2 by downloads among packages declaring credentials AND network',
    previousVersions: ['a@0.9.0'],
    generatedAt: '2026-12-26T00:00:00.000Z',
  });
  assert.equal(rec.schema, REC_SCHEMA);
  assert.deepEqual(Object.keys(rec.strata), ['redline']);
  assert.deepEqual(rec.strata.redline.map((c) => c.spec), ['a@1.0.0', '@s/b@2.0.0']);
  assert.deepEqual(rec.secondary.previous_versions, ['a@0.9.0']);
  assert.equal(rec.counts.selected, 3);
  assert.equal(rec.counts.redline, 2);
  assert.equal(rec.counts.previous_versions, 1);
  assert.match(rec.rule.strata.redline, /declaring credentials AND network/);
  assert.throws(() => buildSelectionRecord({ meta: { specs: ['a@1'] }, stratum: 'x' }), /rule text required/);
});
