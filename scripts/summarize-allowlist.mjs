import fs from 'node:fs';
const f = process.argv[2] || '/tmp/allowlist.json';
const a = JSON.parse(fs.readFileSync(f, 'utf8'));
console.log(JSON.stringify({
  total: a.total, included: a.included_count, excluded: a.excluded_count,
  criteria: a.criteria,
  included_specs: a.included.map((r) => r.spec),
  excluded_sample: a.excluded.slice(0, 8),
}, null, 1));
const byReason = new Map();
for (const r of a.excluded) for (const reason of r.exclusion_reasons) {
  const k = reason.split(':')[0].split(' ')[0];
  byReason.set(k, (byReason.get(k) || 0) + 1);
}
console.log('excluded by:', [...byReason.entries()]);
