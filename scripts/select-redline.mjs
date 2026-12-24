import fs from 'node:fs';
const cat = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/catalog/package/plugins.json', 'utf8'));
const plugins = cat.plugins || [];
const limit = Number(process.argv[3] || 60);
const outFile = process.argv[4] || 'scripts/specs-redline-head.txt';
const metaFile = process.argv[5] || 'scripts/specs-redline-head.json';

const redlineCounts = new Map();
const capCounts = new Map();
for (const p of plugins) {
  for (const r of p.capabilityRedLines || []) redlineCounts.set(r, (redlineCounts.get(r) || 0) + 1);
  for (const c of p.capabilities || []) capCounts.set(c, (capCounts.get(c) || 0) + 1);
}
console.log('total', plugins.length, 'updated', cat.updated, 'count field', cat.count);
console.log('redlines distinct:', [...redlineCounts.entries()].sort((a,b)=>b[1]-a[1]));
console.log('capabilities distinct:', [...capCounts.entries()].sort((a,b)=>b[1]-a[1]));

const hit = (p, subs) => (p.capabilityRedLines||[]).some(r => subs.some(s => String(r).toLowerCase().includes(s)));
const cred = p => hit(p, ['credential','secret','token','password','.ssh','.aws','api-key','apikey']) || (p.capabilities||[]).includes('credential-read');
const net = p => hit(p, ['network','egress','http','exfil']) || (p.capabilities||[]).includes('network');
// candidates: declared redline touching credentials AND network capability, or redline itself mentions both
const rows = plugins.filter(p => ((p.capabilityRedLines||[]).length>0 && cred(p) && net(p)));
rows.sort((a,b)=> (b.downloadsNpm||b.downloads||0)-(a.downloadsNpm||a.downloads||0));
console.log('cred+net redline candidates', rows.length);
for (const p of rows.slice(0,15)) console.log(p.npm, p.version, 'dl', p.downloadsNpm, 'redlines', p.capabilityRedLines, 'caps', p.capabilities, 'tarball', (p.tarball||'').slice(0,80));

const npmRows = rows.filter(p => p.npm && p.version && !String(p.version).includes(' '));
const seen = new Set();
const specs = [];
const meta = [];
for (const p of npmRows) {
  const spec = `${p.npm}@${p.version}`;
  if (seen.has(spec)) continue;
  seen.add(spec);
  specs.push(spec);
  meta.push({spec, npm:p.npm, version:p.version, downloads:p.downloadsNpm??p.downloads??null, stars:p.stars??null, category:p.category??null, capabilities:p.capabilities||[], redlines:p.capabilityRedLines||[], page:p.page||null, tarball:p.tarball||null});
  if (specs.length>=limit) break;
}
fs.writeFileSync(outFile, specs.join('\n')+'\n');
fs.writeFileSync(metaFile, JSON.stringify({catalog_updated:cat.updated, catalog_name:cat.name, total_candidates:rows.length, npm_candidates:npmRows.length, selected:specs.length, specs:meta}, null, 2)+'\n');
console.log('wrote', outFile, specs.length, 'meta', metaFile);
console.log(specs.join('\n'));
