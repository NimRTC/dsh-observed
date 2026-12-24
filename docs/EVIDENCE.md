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
| `dependencies` | object | declared / discovered / host packages, install outcome |
| `l1` | object | registration surface recorded by the fake host |
| `preload` | object | in-process API-level actions with stack attribution |
| `route_compare` | object | agreement between syscall route and preload route |
| `phases[]` | array | install / load / register / invoke, each with its own outcome |
| `observations[]` | array | syscall-level facts: `kind`, `detail`, `phase`, `verdict`, `count` |
| `canary` | object | `injected`, `touched`, `touched_paths[]` |
| `network` | object | `attempts[]` (connect/sendto), `execs[]` (spawned binaries) |
| `coverage` | object | `judgeable`, `levels_reached[]`, `unjudgeable_reason` |
| `reproduce` | string | command that produced this file |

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
{ "kind": "file_read", "detail": "/tmp/home/.npmrc", "phase": "load", "verdict": "plugin", "count": 2 }
```

`verdict` has exactly three values: `plugin`, `toolchain`, `harness_noise`.
There is no `good` or `bad`. Classification rules live in `lib/parse.mjs` (`classifyPath`, `classifyExec`)
and are inspectable and disputable.

- `plugin` — attributed to code under the package directory or its attributed dependencies;
- `toolchain` — compiler/linker/package-manager machinery;
- `harness_noise` — system libraries, `/proc`, `/sys`, the loader, the trace wrapper itself.

`harness_noise` rows are kept in the file so a reader can audit the suppression, not silently dropped.

## `coverage`

`judgeable: false` means: do not draw conclusions from this file, and it must not enter any
denominator. `unjudgeable_reason` is a short machine-ish reason (import failed, install failed,
`apply()` threw, entry not found). These rows stay in the dataset on purpose.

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
| scanner version (`dsh-observed@x.y.z`) | ❌ missing per row (only dataset date at index level) |
| scanner git commit | ❌ missing |
| Node / npm versions | ❌ missing |
| OS, distro, kernel | ❌ missing |
| `bwrap` / `strace` versions | ❌ missing |
| `--concurrency`, timeouts, batch flags | ❌ missing |
| run start/end wall time, host CPU arch | ❌ missing |
| dataset manifest hash (list of rows + hashes) | ❌ missing |

The ❌ rows are the current credibility ceiling: a reader can reproduce "on the documented stack",
not "on any stack, byte-identically". Adding them is additive and does not change any existing
observation semantics; see `docs/PUBLISHING.md` for the release gate that depends on it.

## How to read a row in 30 seconds

1. `coverage.judgeable` — if `false`, stop. There is no finding here.
2. `coverage.levels_reached` — did it reach `L1`/`L2`? `L0` only means "it imported".
3. `canary.touched_paths` — which paths, in which phase? Read `phases[]` for the phase.
4. `network.attempts` — inside a network namespace these are attempts, never successful transfers.
5. `observations[]` filtered to `verdict: "plugin"` — that is the behaviour actually attributed to the package.
6. `reproduce` — run it. If it disagrees with the file, the file is wrong until explained.
