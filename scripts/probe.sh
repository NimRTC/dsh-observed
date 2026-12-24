#!/usr/bin/env bash
set -u
mkdir -p /tmp/probe && cd /tmp/probe || exit 1
for spec in dsh-perm-gate dsh-trust-check; do
  rm -rf "$spec-x"; mkdir -p "$spec-x"
  npm pack "$spec" --ignore-scripts --pack-destination "$spec-x" >/dev/null 2>&1
  tgz=$(ls "$spec-x"/*.tgz 2>/dev/null | head -1)
  echo "===== $spec ($tgz) ====="
  [ -z "$tgz" ] && continue
  mkdir -p "$spec-x/extract"
  tar -xzf "$tgz" -C "$spec-x/extract"
  P="$spec-x/extract/package"
  echo "--- package.json (key fields) ---"
  node -e "const p=require('$P/package.json'); console.log(JSON.stringify({name:p.name,version:p.version,main:p.main,module:p.module,exports:p.exports,type:p.type,dependencies:p.dependencies,peerDependencies:p.peerDependencies,scripts:p.scripts},null,1))"
  echo "--- files ---"
  (cd "$P" && find . -type f -not -path './node_modules/*' | head -40)
  echo "--- entry head ---"
  ENTRY=$(node -e "const p=require('$P/package.json'); const e=(p.exports&&p.exports['.'])||p.main||p.module||'index.js'; console.log(typeof e==='string'?e.replace(/^\.\//,''):(e.import||e.default||e.require||'index.js').replace(/^\.\//,''))")
  echo "ENTRY=$ENTRY"
  head -60 "$P/$ENTRY" 2>/dev/null
  echo "--- imports of @deepseek-ai / cordis / schemastery ---"
  grep -RhoE "from '[^']+'|require\('[^']+'\)|import\('[^']+'\)" "$P" --include='*.js' --include='*.mjs' 2>/dev/null | sort -u | head -40
  echo "--- ctx usage samples ---"
  grep -RhoE "ctx\.[a-zA-Z_][a-zA-Z0-9_.]*" "$P" --include='*.js' --include='*.mjs' 2>/dev/null | sort | uniq -c | sort -rn | head -30
done
