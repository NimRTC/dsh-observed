import fs from 'node:fs';
import path from 'node:path';
const out = process.argv[2] || '/tmp/batch-merged';
const dirs = process.argv.slice(3);
fs.mkdirSync(out, { recursive: true });
let n = 0, dup = 0;
for (const dir of dirs) {
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json') || f === 'summary.json') continue;
    const dest = path.join(out, f);
    if (fs.existsSync(dest)) { dup++; console.log('dup skip', f, 'from', dir); continue; }
    fs.copyFileSync(path.join(dir, f), dest); n++;
  }
}
console.log('merged', n, 'dups', dup, '->', out);
