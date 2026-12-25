#!/usr/bin/env bash
set -u
cd /mnt/d/MyOpen/dsh-observed || exit 99
echo "=== ctl-evil ==="
node bin/dsh-observed.mjs scan fixtures/ctl-evil
echo "EXIT_EVIL=$?"
echo "=== ctl-clean ==="
node bin/dsh-observed.mjs scan fixtures/ctl-clean
echo "EXIT_CLEAN=$?"
echo "=== real npm pkg: dsh-perm-gate (latest) ==="
node bin/dsh-observed.mjs scan dsh-perm-gate
echo "EXIT_REAL=$?"
echo "=== real npm pkg: dsh-trust-check (latest) ==="
timeout 240 node bin/dsh-observed.mjs scan dsh-trust-check
echo "EXIT_REAL2=$?"
echo "=== tests ==="
node --test test/parse.test.mjs test/controls.test.mjs 2>&1 | tail -15
