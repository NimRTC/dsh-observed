#!/usr/bin/env bash
# Real-plugin verification: download several published dsh plugins from npm
# and scan each end-to-end (deps assembly + L0 import + L1 fake-host register).
set -u
cd /mnt/d/MyOpen/dsh-observed || exit 99
OUT=/tmp/dsh-observed-real
mkdir -p "$OUT"
PKGS=("$@")
if [ ${#PKGS[@]} -eq 0 ]; then
  PKGS=(dsh-perm-gate dsh-trust-check dsh-audit)
fi
for spec in "${PKGS[@]}"; do
  echo "===== $spec ====="
  safe=$(echo "$spec" | tr '/@' '__')
  timeout 600 node bin/dsh-observed.mjs scan "$spec" --json --out "$OUT/$safe.json"
  echo "EXIT[$spec]=$?"
  node -e "const e=require('$OUT/$safe.json'); console.log(' pkg='+e.package+'@'+e.version); console.log(' judgeable='+e.coverage.judgeable+' levels=['+e.coverage.levels_reached.join(',')+']'); if(e.coverage.unjudgeable_reason) console.log(' reason='+e.coverage.unjudgeable_reason); console.log(' deps declared='+(e.dependencies?e.dependencies.declared.length:'?')+' installed='+(e.dependencies?e.dependencies.installed:'?')); if(e.l1) console.log(' L1 import_ok='+e.l1.import_ok+' apply_found='+e.l1.apply_found+' completed='+e.l1.completed+' injects=['+e.l1.injects.join(',')+'] events='+e.l1.events.length+' tools=['+e.l1.tools.join(',')+'] services='+e.l1.service_calls.length); if(e.l1&&e.l1.errors.length) console.log(' L1 errors='+e.l1.errors.join(' ;; ')); console.log(' observations='+e.observations.length+' canary='+e.canary.touched+'/'+e.canary.injected+' network=['+e.network.attempts.join(',')+'] execs=['+e.network.execs.join(',')+']')" 2>&1 || echo " (no JSON produced)"
  echo ""
done
echo "===== summary ====="
node -e "
const fs=require('fs');
for(const f of fs.readdirSync('$OUT').filter(x=>x.endsWith('.json')).sort()){
  const e=JSON.parse(fs.readFileSync('$OUT/'+f,'utf8'));
  console.log(f+' judgeable='+e.coverage.judgeable+' levels=['+e.coverage.levels_reached.join(',')+'] obs='+e.observations.length+' canary='+e.canary.touched);
}
"
