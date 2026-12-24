import fs from 'node:fs';
import path from 'node:path';
const base = '/tmp/batch-real-20';
for (const name of process.argv.slice(2)) {
  const f = path.join(base, name + '.json');
  const e = JSON.parse(fs.readFileSync(f, 'utf8'));
  console.log('==', e.package, e.version, 'preload=', JSON.stringify(e.preload).slice(0, 600));
  console.log('obs', e.observations.slice(0, 10));
  console.log('l1', e.l1 && JSON.stringify(e.l1).slice(0, 500));
}
