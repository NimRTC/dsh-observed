# dsh-observed

**Declaration vs behavior evidence layer for DeepSeek Harness (dsh) plugins.**

`dsh-observed` runs a dsh plugin in a sandbox across three phases (install → load → invoke),
with planted canary credentials, and records what was **observed** — never a safety verdict.
Every page follows three sections: `Observed` / `Not observed` / `Not covered`, each backed by a
reproducible command.

## Why

dsh's plugin ecosystem has ~17k plugins. Discovery exists (the catalog), static disclosure exists
(`dsh-trust-check` and a dozen similar scanners), and a few one-shot dynamic scanners exist.
What does not exist is a **continuously maintained, public dataset** of runtime evidence:
per-package pages, version-to-version diffs, and every claim reproducible with one command.

That gap is the project. It is a data product, not a scanner.

## Status

| Piece | State |
|---|---|
| `DESIGN.md` (design) | v0.2 — competitor facts verified, scope narrowed, two-route L1 plan |
| `ASSESSMENT.md` (competitive + feasibility) | 2026-12-25 |
| CLI skeleton (`bin/`, `lib/`) | M0 — install + load phases, `evidence@1` output |
| Control fixtures (`fixtures/ctl-evil`, `fixtures/ctl-clean`) | ✅ verified: evil detected, clean zero |
| L1 (register) / L2 (invoke) | not implemented — M1, preload-first with fake host as fallback |
| Dataset / site | not started — M2 |

The `0.0.1` npm release is a placeholder reserving the package name.

## Use

Requires Linux (bwrap + strace). On Windows, run inside WSL.

```bash
# one package, install + load phases
node bin/dsh-observed.mjs scan <pkg>[@<version>] --json

# the quality gate: must pass before any dataset is published
node --test test/controls.test.mjs
```

Output is a single `dsh-observed/evidence@1` object: declarations from the catalog, per-phase
outcomes, observations with syscall and path, canary touch count, network attempts, and a
`coverage` block that says plainly whether the run was judgeable at all.

`judgeable: false` runs are reported and **excluded from every rate**. We publish coverage,
including when it is embarrassing.

## Non-goals

No verdicts. No realtime blocking. No plugin marketplace. No real credentials — only `CANARY…`
values inside a tmpfs. No composite score.

## License

Code MIT, data CC0-1.0.
