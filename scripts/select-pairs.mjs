import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const listFile = process.argv[2] || 'scripts/specs-redline-head.txt';
const limit = Number(process.argv[3] || 12);
const outFile = process.argv[4] || 'scripts/specs-redline-pairs.txt';
const specs = fs.readFileSync(listFile,'utf8').split(/\r?\n/).map(s=>s.trim()).filter(Boolean).slice(0,limit);
function parseSpec(spec){ const i=spec.lastIndexOf('@'); return i>0?{pkg:spec.slice(0,i),ver:spec.slice(i+1)}:{pkg:spec,ver:null}; }
function cmp(a,b){ const pa=a.split(/[.-]/).map(x=>/^\d+$/.test(x)?Number(x):x), pb=b.split(/[.-]/).map(x=>/^\d+$/.test(x)?Number(x):x); for(let i=0;i<Math.max(pa.length,pb.length);i++){ const x=pa[i]??0,y=pb[i]??0; if(x===y)continue; if(typeof x==='number'&&typeof y==='number')return x-y; return String(x).localeCompare(String(y)); } return 0; }
const pairs=[];
for(const spec of specs){
  const {pkg,ver}=parseSpec(spec);
  try{
    const out=execFileSync('npm',['view',pkg,'versions','--json'],{encoding:'utf8',timeout:60000});
    const vers=JSON.parse(out).filter(v=>typeof v==='string' && cmp(v,ver)<0 && !v.includes('-'));
    vers.sort(cmp);
    const prev=vers[vers.length-1];
    if(prev){ pairs.push(`${pkg}@${prev}`); console.log(spec,'prev',prev); }
  }catch(e){ console.log('ERR',spec,e.message.slice(0,200)); }
}
fs.writeFileSync(outFile,pairs.join('\n')+'\n');
console.log('wrote',outFile,pairs.length);
