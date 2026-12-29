#!/usr/bin/env bash
# Weekly rescan of the pinned selection. Produces evidence and a dataset directory.
# It does NOT publish: publishing is gated by docs/PUBLISHING.md and announced per docs/DISTRIBUTION.md.
#
#   CATALOG=/tmp/catalog/package/plugins.json scripts/weekly.sh [--dry-run] [--next-free-date] [--date YYYY-MM-DD]
#
# Exit codes: 0 ok | 2 sandbox/gate unavailable or failed | 3 bad usage | 4 date dir already holds a dataset (hand runs) | other: underlying command
set -euo pipefail

CATALOG="${CATALOG:-/tmp/catalog/package/plugins.json}"
TOTAL="${TOTAL:-200}"
REDLINE="${REDLINE:-60}"
CONCURRENCY="${CONCURRENCY:-3}"
REPRO_N="${REPRO_N:-36}"
DATE="${DATE:-$(date -u +%F)}"
DRY_RUN=0
NEXT_FREE=0

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift ;;
    --next-free-date) NEXT_FREE=1; shift ;;
    --date) DATE="${2:?--date needs a value}"; shift 2 ;;
    *) echo "usage: CATALOG=... scripts/weekly.sh [--dry-run] [--next-free-date] [--date YYYY-MM-DD]" >&2; exit 3 ;;
  esac
done

# The date may have advanced past published directories; record what this run used so the
# workflow's later steps (gate, branch name) talk about the same dataset. Written again
# after the advance loop below — writing it only here meant it always held the *nominal*
# date, so the PR came out labelled 2026-12-26 while its rows sat in data/2026-12-29/.
printf '%s\n' "$DATE" > .weekly-date

run() {
  if [ "$DRY_RUN" = "1" ]; then echo "[dry-run] $*"; else echo "+ $*"; "$@"; fi
}

[ -f "$CATALOG" ] || { echo "catalog not found: $CATALOG" >&2; exit 3; }

# Refuse to reuse a date directory that already holds a dataset. A rescan writes into
# data/<date>/, so a repeated UTC date (a re-run on the same day, or a date already used
# by a hand-cut release) would silently replace published evidence with a different
# subset. With --next-free-date (what the scheduled workflow uses) the date advances to
# the next day that is free, and says so out loud; a hand run without the flag stops.
while [ -f "data/${DATE}/index.json" ]; do
  EXISTING="$(node -e 'const j=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(`${j.subset||"unknown subset"}, ${(j.entries||[]).length} rows`)' "data/${DATE}/index.json" 2>/dev/null || echo 'subset not readable without node')"
  if [ "$NEXT_FREE" = "1" ]; then
    NEXT="$(date -u -d "${DATE} +1 day" +%F)"
    echo "== data/${DATE}/ is occupied ($EXISTING); moving this run to ${NEXT}. The dataset date is the cycle the rows were written, not a promise about the calendar."
    DATE="$NEXT"
  else
    echo "data/${DATE}/ already holds a dataset ($EXISTING)." >&2
    echo "Refusing to overwrite published evidence. Pass a different --date, or supersede that dataset explicitly." >&2
    exit 4
  fi
done

# Re-record after any advance so the workflow's gate step, branch name and PR title all
# quote the same date the rows were written under (bug: PR said 2026-12-26, data 2026-12-29).
printf '%s\n' "$DATE" > .weekly-date

# Host release (lib/host-release.mjs). The host half of a scan is the @deepseek-ai/*
# packages a plugin imports; left to npm it floats (2026-12-28: 13 rows changed verdict
# between two scans of identical tarballs, and the same drift hard-failed the double-run
# repro). One host per run, taken from a real @deepseek-ai/dsh release, written down
# before the scan so no row can be judged against a different one.
#
# Why a release and not a per-package pin: the first attempt pinned each package to
# whatever range some plugin asked for first, which made the host depend on scan order
# and pushed the first asker's vintage onto everyone (judgeable 90.8% -> 83.0% on
# 2026-12-28). A release has one answer for all 95 packages, and a plugin outside it
# lands in its own cause, host_out_of_range, instead of being called undeclared.
HOST_JSON="data/${DATE}/host.json"
HOST_SPEC="${HOST_SPEC:-@deepseek-ai/dsh@latest}"
mkdir -p "data/${DATE}"
run node scripts/host-release.mjs --out "$HOST_JSON" --spec "$HOST_SPEC"
export DSH_OBSERVED_HOST_MAP="$PWD/$HOST_JSON"

# Snapshot tag comes from the catalog, so re-running the same catalog cannot look like a new selection.
SNAPSHOT="$(node -e 'const c=require(process.argv[1]);process.stdout.write(String(c.updated||c.generated_at||"").slice(0,10))' "$CATALOG")"
[ -n "$SNAPSHOT" ] || SNAPSHOT="$DATE"
TAG="top${TOTAL}-${SNAPSHOT}"
SPECS="scripts/specs-${TAG}.txt"
META="scripts/select-${TAG}.json"
BATCH="/tmp/batch-${TAG}"

# Keep the cohort fixed (2026-12-29). Two runs of the same code and host produced
# judgeable 912/1000 and 899/1000 — not because the scan moved (871 spec strings
# common to both runs had byte-identical verdicts, 792/871 judgeable in each) but
# because re-selecting from a fresh catalog swapped 129 of 1000 specs, mostly the
# same package at a newer version. A weekly number that changes its population every
# week cannot be compared to last week's. So a weekly run re-measures the cohort it
# already has; changing the cohort is a deliberate act (RESELECT=1) and gets an
# ERRATA entry, because it breaks every series in the boards at once.
if [ "${RESELECT:-0}" != "1" ]; then
  # The cohort lives with the dataset that measured it (data/<date>/selection.json), so a
  # fresh CI checkout still finds it. A scripts/specs-*.txt file is not enough: those are
  # written per run and not committed, so "reuse the newest file on disk" would quietly
  # fall back to whatever happens to be in git.
  PREV_DATE="$(ls -1d data/2???-??-?? 2>/dev/null | sort | tail -1 | xargs -r basename)"
  if [ -n "$PREV_DATE" ] && [ -f "data/${PREV_DATE}/selection.json" ]; then
    PREV_SPECS="/tmp/cohort-${PREV_DATE}.txt"
    node -e '
      const s = require(process.argv[1]);
      const specs = s.specs || [];
      if (!specs.length) { console.error("cohort has no specs"); process.exit(1); }
      require("fs").writeFileSync(process.argv[2], specs.join("\n") + "\n");
      console.error(`cohort from ${process.argv[1]}: ${specs.length} specs`);
    ' "$PWD/data/${PREV_DATE}/selection.json" "$PREV_SPECS" || exit 3
    TAG="top${TOTAL}-cohort-${PREV_DATE}"
    SPECS="$PREV_SPECS"
    META="data/${PREV_DATE}/selection.json"
    BATCH="/tmp/batch-${TAG}"
    echo "== cohort fixed to data/${PREV_DATE}/selection.json (set RESELECT=1 to pick a new one, and add an ERRATA entry)"
  fi
fi

echo "== selection $TAG (catalog snapshot $SNAPSHOT, total $TOTAL, redline $REDLINE)"

# 1. quality red line: a broken scanner must not produce a publishable dataset
if [ "$DRY_RUN" = "1" ]; then
  echo "[dry-run] node --test test/controls.test.mjs"
else
  node --test test/controls.test.mjs || {
    echo "controls failed: scanner is broken on this host, refusing to scan (docs/TRUST.md pillar 4)" >&2
    exit 2
  }
fi

# 2. selection is metadata-only and idempotent for a given catalog
if [ -f "$SPECS" ] && [ "$DRY_RUN" = "0" ]; then
  echo "== reusing existing $SPECS (delete it to reselect from this catalog)"
else
  run node scripts/select-top.mjs "$CATALOG" --total "$TOTAL" --redline "$REDLINE" --out "$SPECS" --meta "$META"
fi

# 3. scan every pinned spec
run node scripts/batch.mjs --list "$SPECS" --out "$BATCH" --concurrency "$CONCURRENCY"

# 4. the sample record travels with the data and must exist BEFORE derived views are built:
#    the coverage index reads data/<date>/selection.json to report per-stratum rates
#    (lib/leaderboard.mjs by_stratum). Copying it last would silently downgrade the board
#    to one pooled rate.
run node bin/dsh-observed.mjs dataset build --batch "$BATCH" --out data --date "$DATE" --subset "${TOTAL}-two-stratum"
if [ "$DRY_RUN" = "1" ]; then
  echo "[dry-run] cp $META data/${DATE}/selection.json"
else
  cp "$META" "data/${DATE}/selection.json"
  # Record that this week re-measured an existing cohort instead of selecting one, so a
  # reader can tell two identical selection files apart from two similar-looking ones.
  if [ -n "${PREV_DATE:-}" ] && [ "${RESELECT:-0}" != "1" ]; then
    node -e '
      const fs = require("fs"), p = process.argv[1];
      const s = JSON.parse(fs.readFileSync(p, "utf8"));
      s.reused_from = process.argv[2];
      fs.writeFileSync(p, JSON.stringify(s, null, 2) + "\n");
    ' "data/${DATE}/selection.json" "$PREV_DATE"
  fi
fi

# 4b. point the previous date at its replacements (lib/lifecycle.mjs).
#     Superseded rows stay in their own dated board as a historical record;
#     retracted rows are never re-pointed (restore them first, manually).
PREV="$(ls data 2>/dev/null | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' | grep -vx "$DATE" | sort | tail -1 || true)"
if [ -n "$PREV" ]; then
  run node bin/dsh-observed.mjs lifecycle auto-supersede --data data --date "$PREV" --by-date "$DATE"
else
  echo "== no previous dated dataset; nothing to supersede"
fi

# 4c. double-run reproducibility sample (lib/repro.mjs): re-scan a stratified
#     sample (forced canary/network rows + unjudgeable slice + proportional
#     fill) and require every hard field to match. A hard mismatch is NOT a
#     publishable dataset: exit 2 so no PR-ready output is produced.
REPRO_DIR="/tmp/repro-${TAG}"
if [ "$DRY_RUN" = "1" ]; then
  echo "[dry-run] node bin/dsh-observed.mjs repro sample --data data --date $DATE --n $REPRO_N --out /tmp/repro-specs-${TAG}.txt"
  echo "[dry-run] node scripts/batch.mjs --list /tmp/repro-specs-${TAG}.txt --out $REPRO_DIR --concurrency $CONCURRENCY"
  echo "[dry-run] node bin/dsh-observed.mjs repro compare $BATCH $REPRO_DIR --subset --out data/${DATE}/repro-report.json"
else
  node bin/dsh-observed.mjs repro sample --data data --date "$DATE" --n "$REPRO_N" --out "/tmp/repro-specs-${TAG}.txt"
  node scripts/batch.mjs --list "/tmp/repro-specs-${TAG}.txt" --out "$REPRO_DIR" --concurrency "$CONCURRENCY"
  if ! node bin/dsh-observed.mjs repro compare "$BATCH" "$REPRO_DIR" --subset --out "data/${DATE}/repro-report.json"; then
    echo "repro hard mismatch: dataset ${DATE} is not publishable (docs/PUBLISHING.md gate item 9)" >&2
    exit 2
  fi
fi

# 4d. rebuild the dataset now that repro-report.json exists, so a row the double-run
#     could not reproduce lands as Not covered / unstable_between_runs with its claims
#     withheld, instead of shipping the first run's canary hit as fact. The evidence
#     files are unchanged; only the index is recomputed from them plus the report.
if [ "$DRY_RUN" = "1" ]; then
  echo "[dry-run] node bin/dsh-observed.mjs dataset build --batch $BATCH --out data --date $DATE --subset ${TOTAL}-two-stratum  (after repro, to apply withheld claims)"
else
  node bin/dsh-observed.mjs dataset build --batch "$BATCH" --out data --date "$DATE" --subset "${TOTAL}-two-stratum"
  node -e 'const i=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const w=i.claims_withheld||{count:0,specs:[]};console.log(`== claims withheld: ${w.count}${w.count?` (${w.specs.join(", ")})`:""}`)' "data/${DATE}/index.json" || echo "== claims withheld: not readable (informational only)"
fi

# 5. derived views
run node bin/dsh-observed.mjs site build --data data --out site
run node bin/dsh-observed.mjs export allowlist --data data --date "$DATE" --min-level L1 --out allowlist.json
run node bin/dsh-observed.mjs leaderboard --data data --date "$DATE" --out "data/${DATE}/leaderboard.json"

cat <<EOF

== done: data/${DATE}/  (subset ${TOTAL}-two-stratum, selection ${META})
   not published. Before publishing:
   - docs/PUBLISHING.md gate: 12 items, including spot-checks 6-9, per-stratum rates (11)
   - check data/${DATE}/leaderboard.json has by_stratum, not null
   - git diff --stat data/   and read data/${DATE}/index.json
   - if a published claim moved, add a docs/ERRATA.md entry rather than editing the old row
   - repro double-run: data/${DATE}/repro-report.json must have ok=true (hard fields); soft observation-count diffs are reported, not hidden
EOF
