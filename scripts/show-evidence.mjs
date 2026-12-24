import fs from 'node:fs';
for (const p of process.argv.slice(2)) {
  const e = JSON.parse(fs.readFileSync(p, 'utf8'));
  console.log('==', p, e.package + '@' + e.version);
  console.log('coverage', JSON.stringify(e.coverage));
  console.log('preload', JSON.stringify(e.preload, null, 1));
  console.log('l1.preload_attribution', JSON.stringify(e.l1?.preload_attribution, null, 1));
  console.log('route_compare', JSON.stringify(e.route_compare, null, 1));
  console.log('observations', e.observations.length, 'canary', e.canary.touched, 'net', e.network.attempts.join(','));
}
