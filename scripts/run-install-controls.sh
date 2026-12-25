#!/usr/bin/env bash
set -u
cd /mnt/d/MyOpen/dsh-observed || exit 1
for f in ctl-install-empty ctl-install-echo ctl-install-npm ctl-install-evil ctl-clean; do
  echo "=== $f ==="
  node bin/dsh-observed.mjs scan "fixtures/$f" --json --out "/tmp/${f}.json" >/dev/null 2>/tmp/${f}.err || true
  python3 - "/tmp/${f}.json" <<'PY'
import json, sys
try:
    d = json.load(open(sys.argv[1]))
except Exception as e:
    print("LOAD_ERROR", e); sys.exit(0)
print("canary", d.get("canary"))
for o in d.get("observations", []):
    if "npmrc" in o.get("path","") or o.get("kind") in ("network_attempt","exec"):
        print(" ", o)
print("total_obs", len(d.get("observations", [])))
print("judgeable", d.get("coverage"))
PY
done
