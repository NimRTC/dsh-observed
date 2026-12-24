import fs from 'node:fs';
const dir = process.argv[2] || '/tmp/dsh-observed-real';
let files = [];
try { files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort(); } catch { console.log('no dir', dir); process.exit(0); }
let judgeable = 0;
for (const f of files) {
  const e = JSON.parse(fs.readFileSync(dir + '/' + f, 'utf8'));
  if (e.coverage.judgeable) judgeable++;
  console.log(f, e.package + '@' + e.version, 'judgeable=' + e.coverage.judgeable, 'levels=[' + e.coverage.levels_reached.join(',') + ']', 'obs=' + e.observations.length, 'canary=' + e.canary.touched + '/' + e.canary.injected, e.coverage.unjudgeable_reason ? 'reason=' + e.coverage.unjudgeable_reason.slice(0, 220) : '');
  if (e.l1) console.log('  L1 import_ok=' + e.l1.import_ok + ' apply=' + e.l1.apply_found + ' completed=' + e.l1.completed + ' injects=[' + e.l1.injects.join(',') + '] events=' + e.l1.events.length + ' tools=[' + e.l1.tools.join(',') + '] errors=' + e.l1.errors.join(' ;; ').slice(0, 220));
  console.log('  deps declared=' + (e.dependencies?.declared?.join(',') || '') + ' host=' + (e.dependencies?.host_packages?.join(',') || '') + ' discovered=' + (e.dependencies?.discovered?.join(',') || '') + ' installed=' + e.dependencies?.installed);
}
console.log('TOTAL judgeable ' + judgeable + '/' + files.length);
