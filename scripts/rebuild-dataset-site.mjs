import fs from 'node:fs';
import path from 'node:path';
import { buildDataset } from '../lib/dataset.mjs';
import { buildSite } from '../lib/site.mjs';
import { writeLeaderboard } from '../lib/leaderboard.mjs';

const dateDir = 'data/2026-12-25';
const files = fs.readdirSync(dateDir)
  .filter((f) => f.endsWith('.json') && f !== 'index.json' && f !== 'leaderboard.json')
  .sort()
  .map((f) => path.join(dateDir, f));
console.log(`evidence files: ${files.length}`);
const r = buildDataset({ files, outDir: 'data', date: '2026-12-25' });
console.log(`dataset ${r.date}: total=${r.index.total} judgeable=${r.index.judgeable} L1=${r.index.reached_L1} L2=${r.index.reached_L2} skipped=${r.skipped.length}`);
console.log('network classes', r.index.network_attempt_target_classes);
console.log('canary specs/packages', r.index.specs_with_canary_touch_count, r.index.packages_with_canary_touch_count);
console.log('network specs/packages', r.index.specs_with_network_count, r.index.packages_with_network_count);
const lb = writeLeaderboard({ dataDir: 'data', date: '2026-12-25' }, 'data/2026-12-25/leaderboard.json');
console.log('leaderboard summary', JSON.stringify(lb.summary, null, 2));
const notComparable = lb.axes.version_history.flatMap((vh) => vh.diffs).filter((d) => d.comparability === 'both_runs_no_observations').length;
const totalDiffs = lb.axes.version_history.flatMap((vh) => vh.diffs).length;
console.log(`diffs total=${totalDiffs} not_comparable=${notComparable}`);
const site = buildSite({ dataDir: 'data', outDir: 'site', date: '2026-12-25' });
console.log('site', site);
// sanity checks on generated site
const idx = fs.readFileSync('site/index.html', 'utf8');
const lbHtml = fs.readFileSync('site/leaderboard/index.html', 'utf8');
for (const needle of ['non-random', 'not an ecosystem estimate', 'sandbox_dns', 'L0-only']) {
  if (!idx.includes(needle)) throw new Error(`site index missing: ${needle}`);
  if (!lbHtml.includes(needle) && needle !== 'sandbox_dns') console.log(`note leaderboard missing ${needle}`);
}
if (!lbHtml.includes('sandbox_dns')) console.log('note leaderboard missing sandbox_dns (older summary?)');
for (const bad of ['Packages touching canary credentials', 'external network']) {
  if (idx.includes(bad) || lbHtml.includes(bad)) throw new Error(`stale wording remains: ${bad}`);
}
console.log('site wording checks OK');
