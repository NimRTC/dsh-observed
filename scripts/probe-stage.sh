#!/usr/bin/env bash
set -u
rm -rf /tmp/probe3 && mkdir -p /tmp/probe3 && cd /tmp/probe3 || exit 1
cat > package.json <<'JSON'
{"name":"stage","version":"0.0.0","private":true}
JSON
npm install --ignore-scripts --legacy-peer-deps --no-audit --no-fund "@deepseek-ai/schemastery@^3.18.1" "@deepseek-ai/cordis@^4.0.1" "yaml@^2.5.0" 2>&1 | tail -8
echo "exit=${PIPESTATUS[0]}"
ls node_modules/@deepseek-ai 2>&1
ls node_modules 2>&1 | head -20
# now test merging into a copied plugin dir without lockfile
rm -rf /tmp/probe4 && mkdir -p /tmp/probe4 && cd /tmp/probe4
npm pack dsh-audit@0.5.2 --ignore-scripts --pack-destination . >/dev/null 2>&1
tar -xzf dsh-audit-0.5.2.tgz
cd package
rm -f package-lock.json
rm -rf node_modules
cp -a /tmp/probe3/node_modules .
echo "merged:"
ls node_modules/@deepseek-ai 2>&1
node --input-type=module -e "await import('/tmp/probe4/package/lib/index.js'); console.log('IMPORT_OK')"
