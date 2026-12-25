#!/usr/bin/env bash
set -u
cd /mnt/d/MyOpen/dsh-observed || exit 1
for q in "dsh-plugin" "deepseek-harness" "dsh" "deepseek" "cordis" "dsh-audit"; do
  curl -s "https://registry.npmjs.org/-/v1/search?text=$q&size=100" -o "/tmp/search-$q.json" || true
  curl -s "https://registry.npmjs.org/-/v1/search?text=$q&size=100&from=100" -o "/tmp/search2-$q.json" || true
done
node <<'NODE'
const fs=require('fs');
const names=[]; const seen=new Set();
function add(n){ if(n && !seen.has(n)){ seen.add(n); names.push(n);} }
for(const file of ['scripts/specs-real-120.txt','scripts/specs-real-60.txt','scripts/specs-real-20.txt']){
  try{ for(const n of fs.readFileSync(file,'utf8').split(/\r?\n/).map(s=>s.trim()).filter(Boolean)) add(n); }catch{}
}
for(const q of ["dsh-plugin","deepseek-harness","dsh","deepseek","cordis","dsh-audit"]){
  for(const p of [`/tmp/search-${q}.json`,`/tmp/search2-${q}.json`]){
  try{
    const j=JSON.parse(fs.readFileSync(p,'utf8'));
    const objs=j.objects||[];
    objs.sort((a,b)=>((b.downloads&&b.downloads.weekly)||0)-((a.downloads&&a.downloads.weekly)||0));
    for(const o of objs){ const n=o.package&&o.package.name; if(n && (n.includes('dsh')||n.includes('cordis'))) add(n); }
  }catch(e){ console.log(p,'ERR',e.message); }
  }
}
const out=names.slice(0,200);
fs.writeFileSync('scripts/specs-real-200.txt', out.join('\n')+'\n');
console.log('discovered unique', names.length, 'writing', out.length);
NODE
wc -l scripts/specs-real-200.txt; tail -n 20 scripts/specs-real-200.txt
