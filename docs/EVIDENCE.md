# `evidence@1` field reference

One file = one package version + one run. This page lists what each block means, and, honestly,
which provenance fields are still missing before a row is fully self-describing.

## Top level

| Field | Type | Meaning |
|---|---|---|
| `schema` | string | `dsh-observed/evidence@1` |
| `generated_at` | ISO-8601 UTC | when the run finished |
| `package`, `version`, `spec` | string | exact target, `spec` = `name@version` |
| `tarball_sha256` | hex | SHA-256 of the tarball bytes that were actually unpacked and run |
| `host_profile` | string | which fake-host surface was used, e.g. `dsh@0.2.x` |
| `dependencies` | object | declared / peer_packages / discovered / host packages, install outcome. Every declared peer is installed (not only `@deepseek-ai/*`); ranges npm cannot fetch from a staging dir (`file:`, `link:`, `workspace:`, git) are skipped and listed in `skipped_non_registry` instead of sinking the batch install |
| `l1` | object | registration surface recorded by the fake host |
| `preload` | object | in-process API-level actions with stack attribution |
| `route_compare` | object | agreement between syscall route and preload route |
| `phases[]` | array | install / load / register / invoke, each with its own outcome |
| `observations[]` | array | syscall-level facts: `kind`, `path`, `phase`, `verdict`, `count` (only `plugin`-attributed rows are kept; see below) |
| `canary` | object | `injected`, `touched`, `touched_paths[]`, `touched_by_phase`, `toolchain_touched_paths[]` (toolchain self-reads, excluded from `touched`); since 2026-12-29 also `plugin_code_touched`, `plugin_code_touched_paths[]`, `cli_self_read_paths[]`, `cli_self_read_openers{}` (opener split, see below); since 2026-12-27 `undetermined_paths[]` (opener never resolved) and `touched_openers{}` |
| `network` | object | `attempts[]` (connect/sendto), `execs[]` (spawned binaries), `dns_lookups[]` (resolver addresses this row contacted on port 53, since 2026-12-30), `target_classes` (`localhost`/`sandbox_dns`/`dns_resolver`/`other`). Since 2026-12-30 port 53 is its own class: a resolver address (`168.63.129.16` on an Azure runner, `127.0.0.53` on stock Ubuntu) belongs to whoever runs the sandbox, so a DNS lookup is never counted as an outbound connection. Before that fix all 46 `other` attempts in the 2026-12-28 dataset were `168.63.129.16:53`, i.e. name resolution misread as egress. `dns_lookups` holds **addresses, not names**: strace exposes a lookup only as a send to port 53, so the queried hostname is not observable and the field does not pretend otherwise. The list is derived from the same `attempts[]` that produce `target_classes`, and `buildDataset()` refuses to write an index where a row with a resolver attempt carries an empty list (that contradiction shipped once, in the 2026-12-29 run, from a parse-side map nothing wrote to). |
| `coverage` | object | `judgeable`, `levels_reached[]`, `unjudgeable_reason`, `not_covered_cause`, `missing_packages[]`, `host_dep_declaration{}` (2026-12-29+, peer/dev/optional/dependency/none per unresolved host package) |
| `reproduce` | string | command that produced this file |
| `provenance` | object | scanner name/version/git commit, Node/npm, OS/distro/kernel/arch, `bwrap`/`strace` versions, traced syscalls, scan options/timeouts/concurrency, `started_at` (rows scanned before this field existed omit it) |

## `dependencies`

`declared` (from the package manifest), `discovered` (bare imports found in source),
`host_packages` and `host_packages_expanded` (fake `@deepseek-ai/*` host modules installed to make
`apply()` runnable), `installed`/`exit`/`reason`, and `extra_specs`/`extra_results`.

Install runs outside the sandbox with `--ignore-scripts`. That is a delivery-path decision, not a
security guarantee: a malicious dependency still executes later, inside the sandbox, when required.

## `l1`

`import_ok`, `apply_found`, `completed`, and what the proxy context recorded:
`injects[]`, `events[]`, `tools[]`, `registrations[]`, `service_calls[]`, plus
`preload_attribution` (`actions`, `attributed`, `sample[]`).

`service_calls` is a logged call list, not a semantic claim. It shows what the plugin asked the host
for, in order.

## `observations[]`

Each entry is one class of fact, not one syscall:

```json
{ "kind": "file_read", "path": "/tmp/home/.npmrc", "phase": "load", "verdict": "plugin", "count": 2 }
```

`verdict` has exactly three values in the classification rules: `plugin`, `toolchain`, `harness_noise`.
There is no `good` or `bad`. Classification rules live in `lib/parse.mjs` (`classifyPath`, `classifyExec`)
and are inspectable and disputable. Only `plugin`-attributed rows are written to `observations[]`;
`toolchain`/`harness_noise` classification happens at parse time and those rows are suppressed from the
published observations (toolchain canary self-reads are instead recorded explicitly under
`canary.toolchain_touched_paths`).

- `plugin` — attributed to code under the package directory or its attributed dependencies;
- `toolchain` — compiler/linker/package-manager machinery;
- `harness_noise` — system libraries, `/proc`, `/sys`, the loader, the trace wrapper itself.

### Three shapes of a canary touch (both `2026-12-28` rows checked at source level)

A canary touch means *the traced process tree opened that path*. It does not say **who** opened
it or **why**. The two touched rows in `2026-12-28` were each checked against the exact tarball
the dataset records (`tarball_sha256` re-hashed after download — both matched):

| Row | Who opened the file | Why | Sent anywhere? |
|---|---|---|---|
| `@hyzyn/dsh-docker@0.18.5` | `/usr/bin/docker`, a child process — 10 execs of `docker ps`, 10 reads of `.docker/config.json`, same count | the docker CLI loads `~/.docker/config.json` on every invocation (registry auths / credential helpers); the plugin's own JS never opens that path | no — `network.attempts` empty |
| `dsh-plugin-tool-management@0.30.2` | the plugin's own JS: `readFileSync(join(home, '.npmrc'))` in `lib/compat/host-roots.js:200` and `:324` | resolve `prefix=` and `cache=` so `npm install -g` lands on the right host root | no — `network.execs` empty, `network.attempts` empty |

Two shapes, both config loading:

1. **Delegated CLI read.** The plugin shells out to a CLI that reads its own config. This is the
   same class as npm opening `~/.npmrc`, which is already recorded separately under
   `canary.toolchain_touched_paths` — except `docker` is not a toolchain binary, so since
   2026-12-29 the scanner records this shape under `canary.cli_self_read_paths` (with the opener
   in `cli_self_read_openers`), apart from plugin-code reads. `plugin_code_touched_paths` holds
   only the reads that node running the package did itself. The exec and the read are both in
   `observations[]` with the same `count`, which is how you can tell.
2. **Config parse where the file also holds tokens.** The whole `.npmrc` is read into memory
   (so a real `_authToken` line is in that buffer), but only `prefix=` / `cache=` are matched and
   nothing is written or sent.

Rules that keep the split honest: `touched` counts every canary path the tree opened (unchanged
meaning, comparable across datasets); `plugin_code_touched_paths` is the subset node itself
opened; `cli_self_read_paths` is the subset whose **every** open came from an external CLI child
(`lib/parse.mjs: isExternalCliImage` — bin directories only, excluding node/npm/pnpm/sh).
A mixed read (plugin code in one phase, CLI in another) stays plugin code: mixed resolves toward
the plugin. `toolchain_touched_paths` (npm/pnpm self-reads) is unchanged and stays out of both.

**Third bucket, `canary.undetermined_paths` (since 2026-12-27).** An opener is resolved from the
pid's image, and a pid we never saw `execve` resolves to the empty string. Until 2026-12-27 those
reads were filed as plugin-code reads, which is a claim the trace does not support: measured that
day, `@hyzyn/dsh-docker@0.18.5` exec'd `docker` 10× and `~/.docker/config.json` was opened 10×,
yet the opening pid had no image on record and the row read `plugin_code_touched: 1`. An
unresolved opener is now `undetermined`: not plugin code, not an excused CLI read, and not
evidence against the plugin. `canary.touched_openers` records, per path, every opener we did
resolve with its count (the empty key is the unresolved one), so each row explains itself.
`strace` also traces `execveat` now, so an `execveat`-style launch no longer loses its image.
The three buckets partition `touched_paths`; `scripts/audit.mjs` refuses a dataset where they
do not.

Neither is a credential use and neither is evidence of intent. Both stay published as `touched`,
because the path *was* opened — the explanation lives here, not in a verdict.

## `coverage`

`judgeable: false` means: do not draw conclusions from this file, and it must not enter any
denominator. `unjudgeable_reason` is a short machine-ish reason (import failed, install failed,
`apply()` threw, entry not found). These rows stay in the dataset on purpose.

`not_covered_cause` is a machine-readable code *inside* the Not covered state — there is no
fourth state, and a cause is never a verdict. One of:

| Cause | Meaning |
|---|---|
| `load_not_run` | the load phase never ran for a reason we cannot attribute more precisely |
| `patch_only_bundle` | the package carries `dsh.bundle.patch` and no entry point at all (`@hui-xu-ai/dsh-wensu`, `@mackwan84/dsh-ui-mockup-bundle`, `@stardustlc/dsh-suite`). Nothing to import, so there is no behavior to observe — a shape, not a failure |
| `host_contract_mismatch` | the import failed on the host's *shape*, not on a missing file: a named export (`does not provide an export named`) or a subpath (`is not defined by "exports"`) the installed `@deepseek-ai` version does not have. The plugin was built against a different host API; this says nothing about its behavior |
| `undeclared_host_dep` | the entry imports `@deepseek-ai/*` host packages that did not resolve in the scan copy, so nothing loads. The cause name is historical: `host_dep_declaration` (below) says whether the plugin actually declared them |
| `missing_package` | an import failed on a package outside `@deepseek-ai/*` |
| `runtime_unsupported` | the published code uses syntax the scan runtime cannot parse. Measured: `@lukstei/dsh-client-kanban@0.3.0-rc.4.2` ships `using observation = await …` (explicit resource management), which Node 22 rejects and Node 24 accepts — a newer runtime may load it fine, so this is not a plugin defect |
| `platform_unsupported` | the plugin refuses this OS (`Unsupported FinShield DSH Unix platform`), so there is nothing to observe here |
| `entry_import_failed` | the entry import failed for another reason (syntax, throw at module scope, …). From 2026-12-29 on the row also carries `import_error_kind` — `syntax_error`, `subpath_not_exported`, `directory_import`, `module_resolution`, `environment`, `timeout`, `runtime_throw`, `other` — which says what the failure looked like, not whose fault it is. On 2026-12-28 this was 39 of the 100 not-covered rows and a black box |

`missing_packages[]` lists the unresolved package names for the two `missing_*` causes. A subpath or
named-export error only counts as `host_contract_mismatch` when the error names a `@deepseek-ai/*`
package: the same error text against a third-party dependency is the plugin's own import, and
filing it against the host would be the same mistake pointing the other way.

`host_dep_declaration` (2026-12-29+) maps each unresolved host package to its slot in the
plugin manifest, because the same cause hides three different stories and one scan gap. It
covers only `@deepseek-ai/*` names: a row can be missing a third-party dependency at the same
time, and that one is not the host's to provide.

| Status | Meaning | How to read it |
|---|---|---|
| `peer` | listed in `peerDependencies` | historically read as "the host provides it". Host probe 2026-12-26 on dsh 0.3.0-rc.4: `dsh plugin add` **refuses** the package when its peer range excludes the running dsh version, and after an explicit `allow-version` the module still fails to import (`Cannot find package '@deepseek-ai/cordis'`) because pnpm does not install peers and the host does not inject its own copies |
| `dev` | listed only in `devDependencies` | same outcome as `peer`: present in the author's repo, absent from an installed profile |
| `optional` | listed in `optionalDependencies` | same, declared weaker |
| `dependency` | listed in `dependencies` but did not install | a **scan-side** install gap (measured 2026-12-26: `dsh-remote@2.1.2` ships a partial bundled `node_modules` and the scan then skipped the rest). In a real host `dsh plugin add dsh-remote@2.1.2` installs `@deepseek-ai/schemastery` and the plugin loads with no import error — the only status here that a real host fixes on its own |
| `none` | not declared anywhere | relies on the host's global module resolution; host probe: fails at import (`Cannot find package '@deepseek-ai/dsh-session'`) |

**Host probe method (repeatable).** Install the CLI to a scratch prefix (`npm i @deepseek-ai/dsh@0.3.0-rc.4`), point `DSH_HOME` at a directory **outside** that prefix (otherwise Node's walk-up finds the CLI's own `node_modules` and hand-installed plugins appear to work), then for each spec: `dsh --profile p --from-default-profile headless --dump-config`, `dsh plugin --profile p add <spec>`, `dsh --profile p headless "…"`, and grep the boot log for `failed to import`. Control on 2026-12-26: `@240xu/dsh-websearch@2.45.12` (judgeable L2) installs and boots clean with the same procedure.

A run recorded before 2026-12-26 has no `not_covered_cause`, and one before 2026-12-29 has no
`host_dep_declaration` (both are additive; readers must tolerate absence and fall back to
`unjudgeable_reason` / "not recorded for this dataset").

## Provenance: recorded vs missing

A row is only as strong as its environment record. Current state:

| Field | Status |
|---|---|
| package, version, spec | ✅ |
| `tarball_sha256` | ✅ |
| `host_profile` | ✅ |
| `reproduce` command | ✅ |
| per-phase outcome | ✅ |
| `generated_at` | ✅ |
| scanner version (`dsh-observed@x.y.z`) | ✅ `provenance.scanner.version` (new scans) |
| scanner git commit | ✅ `provenance.scanner.git_commit` (+ `git_dirty`) |
| Node / npm versions | ✅ `provenance.runtime.node` / `.npm` |
| OS, distro, kernel | ✅ `provenance.runtime.platform` / `.distro` / `.os_release` |
| `bwrap` / `strace` versions | ✅ `provenance.tools` |
| `--concurrency`, timeouts, batch flags | ✅ `provenance.options` (concurrency via `DSH_OBSERVED_CONCURRENCY` from `scripts/batch.mjs`) |
| run start time, host CPU arch | ✅ `provenance.started_at` / `runtime.arch` (end time is `generated_at`) |
| dataset manifest hash (list of rows + hashes) | ✅ `index.json evidence_manifest` + `evidence-manifest.txt` (per-file `evidence_sha256`) |
| exact host builds (`@deepseek-ai/*` versions) | ✅ from `2026-12-30`: `index.host` + `data/<date>/host.json` (run digest, pinned package versions, requested ranges), per row `provenance.host_pin` |

**Why the host pin exists.** `host_profile` only names a floating range (`dsh@0.2.x`). Until
2026-12-30 every scan process resolved each `@deepseek-ai/*` package from npm on its own, so the
host could change between two scans of the same tarball. Measured 2026-12-28: thirteen rows moved
between the 12-29 and 12-30 scans with `tarball_sha256` unchanged — `@lukstei/dsh-session-handoff@0.3.0-rc.4.2`
went from "no export named `SessionLogOffset`" (host_contract_mismatch) to loading `L0+L1+L2`, and
`dsh-web-search-zhipu@0.1.0` moved the other way — because a new 0.2.x host was published in
between. The same drift hard-failed that night's repro gate: two scans half an hour apart, two
different hosts.

From that, `scripts/weekly.sh` resolves **one host release** before any plugin is scanned
(`node scripts/host-release.mjs --out data/<date>/host.json --spec @deepseek-ai/dsh@latest`) and
exports it as `DSH_OBSERVED_HOST_MAP`; every scan process and the double-run repro read the same
file. `index.host.host_version` names the release it came from (`@deepseek-ai/dsh@0.4.0-rc.1`),
`index.host.packages` the exact version of each of its 90-odd `@deepseek-ai/*` packages, and
`index.host.digest` is sha256 over the sorted `name@version` lines, so two datasets sharing a
digest were measured against the same host, and a row that flips between them is the plugin's
business, not the calendar's.

**Why a release and not a per-package pin.** The first attempt (2026-12-28, `85a8f63`) let the
first scan process that needed a package resolve it and froze that answer for everyone. It made the
host stable and the repro pass, but it made the host depend on scan order, and it pushed the first
asker's vintage onto every later plugin: `judgeable` fell 90.8% → 83.0% and
`undeclared_host_dep` jumped 42 → 109, because plugins written against 0.4.x were being measured
against a 0.2.x host and then blamed for not declaring it. A release has one answer for all its
packages and no order. A plugin that declares a host range this release does not satisfy is not
called undeclared — it gets its own cause, `host_out_of_range`, with `host_out_of_range:
[{name, range, pinned}]` in `provenance.host_pin`.

One deliberate leniency: when a declared range carries no prerelease tag, a prerelease host is
compared by its release triple (`0.4.0-rc.1` as `0.4.0`). Under strict semver `^0.4.0` excludes
the prerelease, and the only host installable today *is* a prerelease; judging on that rule would
file plugins as out of range for a rule nobody meant to write. Ranges that do name a prerelease
(`^0.4.0-rc.1`) are compared as written.

**When the double-run disagrees about behaviour, the row is withheld.** 2026-12-30:
`dshmarket@1.89.1` read the fake `~/.npmrc` in one run (136 observations) and did almost nothing in the
other (3). Same tarball, same host, same verdict — different behaviour, because its index fetch
worked once. A canary hit we cannot reproduce is not evidence about the plugin; it is evidence about
the run. So the row is published unjudged: `coverage.judgeable=false`,
`not_covered_cause=unstable_between_runs`, no level and no canary claim, with both runs' numbers kept
in `reproducibility` and the raw observation left untouched in the evidence file. There is still no
fourth state — an unstable row is Not covered, and Not covered is not a finding.

Verdict fields (`tarball_sha256`, `host_pin`, `judgeable`, `levels_reached`) must match exactly; a
difference there blocks the release instead of withdrawing the row.

Rows in `data/2026-12-25/` predate per-row provenance: they honestly omit `provenance`, and the board
header says so instead of inventing a commit. Dataset `data/2026-12-26/` is the first fully
Stage-2 dataset (`docs/PUBLISHING.md`): every row carries `provenance` and the manifest hash
`15027fbc82bb2994ca349514084271867b5c077697a8c45068983ebbe6dcc2bd`. Adding provenance is additive
and changes no existing observation semantics; the canary restatement between the two datasets
is recorded in `docs/ERRATA.md`.

## How to read a row in 30 seconds

1. `coverage.judgeable` — if `false`, stop. There is no finding here.
2. `coverage.levels_reached` — did it reach `L1`/`L2`? `L0` only means "it imported".
3. `canary.touched_paths` — which paths, in which phase? Read `phases[]` for the phase.
4. `network.attempts` — inside a network namespace these are attempts, never successful transfers.
5. `observations[]` filtered to `verdict: "plugin"` — that is the behaviour actually attributed to the package.
6. `reproduce` — run it. If it disagrees with the file, the file is wrong until explained.

## Intervals: how a rate is quoted

Every rate in `index.json` / `leaderboard.json` travels with a Wilson 95% interval
(`judgeable_wilson95`, `L1_wilson95`, `L2_wilson95`, and the same fields per stratum). One
number, one denominator, one interval — a bare percentage is not a citation of this project.

The interval is the Wilson score interval with denominator `1 + z²/n`. Until 2026-12-27
`lib/dataset.mjs` divided by `1 + z²/(2n)`, which made every published interval slightly too
narrow: `2026-12-28` printed 88.15–91.89 where the sample supports 87.98–91.71 for 900 of
1000. The error grows as the denominator shrinks, so small strata were the most affected.
An interval that is too narrow overstates precision, which is the one direction a dataset
like this cannot be wrong in, so the formula is now checked against reference values in
`test/leaderboard.test.mjs` and recomputed independently by `scripts/audit.mjs` (enforced for
datasets dated 2026-12-29 and later; earlier dates are reported as not enforced rather than
retro-edited).

## Which rows a weekly number is actually about

A weekly run re-measures a **fixed cohort**: the spec strings recorded in the previous dataset's
`data/<date>/selection.json` (`RESELECT=1` is the only way to pick a new one, and that
gets an ERRATA entry because it breaks every series at once). Before 2026-12-30 the
selection was re-derived from a fresh catalog on every run, and the effect was not
subtle: two runs of the same commit on the same host (`52299730445`, `52429820449`)
produced `judgeable` 912/1000 and 899/1000, and **129 of the 1000 specs differed**
between them — mostly the same package at a newer version. On the 871 spec strings
common to both runs the verdicts were byte-identical: 792/871 judgeable in each, zero
judgeable flips, zero level flips. The scan did not move; the population did.

So `index.json` carries a `churn` block: `common` / `added` / `removed` /
`same_package_new_version` against the previous dated dataset, plus
`judgeable_rate_on_common` for that overlap. **Quote the overlap rate for week-over-week
movement.** The pooled `judgeable_rate` describes this week's set of plugins, not a change
in the ecosystem, and the coverage board prints both with that distinction spelled out.
`churn` is `null` for the first dataset of a series — there is no baseline to invent.
