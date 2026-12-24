import fs from 'node:fs';
const dir = '/tmp/dsh-observed-real';
for (const name of process.argv.slice(2)) {
  const e = JSON.parse(fs.readFileSync(`${dir}/${name}.json`, 'utf8'));
  console.log('==', e.package, e.version);
  console.log('deps=', JSON.stringify(e.dependencies));
  console.log('obs total', e.observations.length);
  const byKind = {};
  for (const o of e.observations) byKind[o.kind] = (byKind[o.kind]||0)+1;
  console.log('byKind', byKind);
  console.log(e.observations.slice(0, 20).map(o => ` ${o.phase} ${o.kind} ${o.path} x${o.count}`).join('\n'));
}
