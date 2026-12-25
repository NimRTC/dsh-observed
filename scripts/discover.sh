#!/usr/bin/env bash
set -u
cd /mnt/d/MyOpen/dsh-observed || exit 1
echo "--- registry search dsh-plugin ---"
curl -s "https://registry.npmjs.org/-/v1/search?text=dsh-plugin&size=60" -o /tmp/search1.json || true
echo "--- registry search deepseek-harness ---"
curl -s "https://registry.npmjs.org/-/v1/search?text=deepseek-harness&size=60" -o /tmp/search2.json || true
node -e "
const fs=require('fs');
const names=new Set();
for(const f of ['/tmp/search1.json','/tmp/search2.json']){
  try{
    const j=JSON.parse(fs.readFileSync(f,'utf8'));
    for(const o of (j.objects||[])){ const n=o.package&&o.package.name; if(n) names.add(n); }
  }catch(e){ console.log(f,'ERR',e.message); }
}
const known=['dsh-perm-gate','dsh-trust-check','dsh-audit','dsh-plugin-audit','dsh-plugin-guard','deepseek-harness-sentinel'];
const extra=[...names].filter(n=>!known.includes(n)).slice(0,40);
console.log('discovered total',names.size);
console.log(extra.join('\n'));
fs.writeFileSync('/tmp/candidates.json', JSON.stringify(extra,null,1));
"
