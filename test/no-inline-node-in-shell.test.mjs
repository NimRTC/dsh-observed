import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// On 2026-12-29 a single `node -e '...require("data/2026-12-30/index.json")...'` line inside
// weekly.sh killed a run that had already scanned 1000 plugins, passed the double-run gate
// and built the dataset: require() treats "data/..." as a package specifier. Nothing could
// catch it — bash -n only parses, the dry-run path prints instead of executing, and the line
// carried a 90-minute scan in front of it. The same shape of bug sat behind 2>/dev/null
// elsewhere, invisible.
//
// The rule that prevents the repeat: the shell scripts carry no inline JavaScript. Anything
// a pipeline needs to compute lives in lib/ or bin/, where a test can call it with a fixture
// in milliseconds instead of a 100-minute workflow dispatch.
test('weekly.sh contains no inline node programs', () => {
  const sh = fs.readFileSync('scripts/weekly.sh', 'utf8');
  const hits = sh.split('\n')
    .map((line, i) => ({ line, i: i + 1 }))
    .filter(({ line }) => /\bnode\s+-e\b/.test(line));
  assert.deepEqual(hits.map((h) => `${h.i}: ${h.line.trim()}`), []);
});
