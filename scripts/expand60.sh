#!/usr/bin/env bash
set -u
cd /mnt/d/MyOpen/dsh-observed || exit 1
curl -s "https://registry.npmjs.org/-/v1/search?text=dsh-plugin&size=100" -o /tmp/search1.json || true
curl -s "https://registry.npmjs.org/-/v1/search?text=deepseek-harness&size=100" -o /tmp/search2.json || true
curl -s "https://registry.npmjs.org/-/v1/search?text=dsh-audit&size=50" -o /tmp/search3.json || true
node <<'NODE'
const fs=require('fs');
const names=[]; const seen=new Set();
function add(n){ if(n && !seen.has(n)){ seen.add(n); names.push(n);} }
// start with curated known-good 20
for(const n of fs.readFileSync('scripts/specs-real-20.txt','utf8').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)) add(n);
for(const f of ['/tmp/search1.json','/tmp/search2.json','/tmp/search3.json']){
  try{
    const j=JSON.parse(fs.readFileSync(f,'utf8'));
    const objs=j.objects||[];
    objs.sort((a,b)=>((b.downloads&&b.downloads.weekly)||0)-((a.downloads&&a.downloads.weekly)||0));
    for(const o of objs){ const n=o.package&&o.package.name; if(n) add(n); }
  }catch(e){ console.log(f,'ERR',e.message); }
}
const out=names.slice(0,60);
fs.writeFileSync('scripts/specs-real-60.txt', out.join('\n')+'\n');
console.log('total discovered unique', names.length);
console.log('writing', out.length);
console.log(out.join('\n'));
NODE
cat scripts/specs-real-60.txt
wc -l scripts/specs-real-60.txt
