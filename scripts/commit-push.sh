#!/usr/bin/env bash
set -ux
cd /mnt/d/MyOpen/dsh-observed || exit 1
git config user.name "NimRTC" || true
git config user.email "cursoragent@cursor.com" || true
git add -A
git status --short
git commit -m "M1: dependency staging, L1 fake-host register, real-plugin verification 6/6 judgeable" || true
git log --oneline -3
git push origin HEAD
echo PUSH_EXIT=$?
