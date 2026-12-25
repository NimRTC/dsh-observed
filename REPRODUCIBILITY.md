# Reproducibility

Goal: a stranger with a Linux box should be able to re-run one published row and get the
same facts — or, if not the same, an explanation of why not.

## Supported stack

| Platform | Status |
|---|---|
| Linux x86_64, Ubuntu 22.04, `bubblewrap` + `strace` from distro packages | tested (CI) |
| Other Linux distros with `bwrap` ≥ 0.6 and `strace` ≥ 5 | expected to work, not CI-verified |
| Windows | via WSL2 only; not verified, `bwrap` inside WSL needs a recent kernel |
| macOS / *BSD | unsupported (no `bwrap`, no `strace`) |

`bwrap` and `strace` are the hard requirements. There are no npm runtime dependencies.

## One-command sanity check

The quality gate must pass before you trust anything else in the repo:

```bash
git clone https://github.com/NimRTC/dsh-observed.git
cd dsh-observed
git checkout <tag-or-commit>

node --test test/controls.test.mjs     # ctl-evil / ctl-invoke-evil / ctl-clean
```

Expected: `ctl-evil` observed (canary read, network attempt, shell exec),
`ctl-invoke-evil` only in the invoke phase, `ctl-clean` with zero plugin-attributed observations.
If this fails, the scanner is broken in your environment and no dataset row is meaningful yet.

## Re-run one row

Take any row from `data/<date>/<pkg>@<ver>.json`:

```bash
dsh-observed scan dsh-image-gen@0.14.2 --profile dsh@0.2.x --json > /tmp/row.json
```

Then compare against the published file:

```bash
# 1. same bytes?
sha256sum <(npm pack dsh-image-gen@0.14.2 --silent | xargs ...)  # or: npm view dsh-image-gen@0.14.2 dist.integrity
# 2. same levels?
node -e 'const a=require("/tmp/row.json"),b=require("./data/2026-12-25/dsh-image-gen_0.14.2.json");
console.log(a.coverage, b.coverage)'
# 3. same behaviour surface?
dsh-observed diff ./data/2026-12-25/dsh-image-gen_0.14.2.json /tmp/row.json
```

`diff@1` is descriptive: it lists added/removed observations, canary/network deltas and
tool/event surface changes. It does not decide which side is "right".

## What a row must carry to be reproducible

Recorded today in `evidence@1`:

| Field | Purpose |
|---|---|
| `package`, `version`, `spec` | exact target |
| `tarball_sha256` | immutability of the bytes actually executed |
| `host_profile` | which fake-host surface was used (`dsh@0.2.x`) |
| `dependencies` | declared + discovered + host packages, and whether install succeeded |
| `phases[]` | install / load / register / invoke, with per-phase outcome |
| `l1`, `preload`, `route_compare` | registration surface and dual-route attribution |
| `observations[]` | syscall level facts with path/verdict |
| `canary`, `network` | injected vs touched canaries; network attempts and execs |
| `coverage` | `judgeable`, `levels_reached`, `unjudgeable_reason` |
| `reproduce` | the command that produced the file |
| `generated_at` | when |

Known gaps — see `docs/EVIDENCE.md` for the full list and status. The important ones:

- scanner version and git commit are **not** yet embedded per row (only the dataset date);
- Node/npm/glibc/`bwrap`/`strace` versions and kernel are **not** yet embedded;
- `--concurrency`, timeouts and batch flags are **not** yet embedded;
- timing-sensitive ordering inside a phase is not stable across runs.

Until these land, reproducibility is "same stack, same commit, same result expected", not
"any stack, byte-identical output".

## Non-determinism we already know about

- **strace sequencing**: interleaving of `-f` child output varies; observation order is not stable.
- **npm metadata**: registry responses and dist-tags can change between runs; only tarball hashes are stable.
- **network attempts**: inside `--unshare-all` a connect is recorded as an attempt, never as a success. DNS results differ.
- **install timing**: install phase duration varies; timeouts can flip a row between judgeable and unjudgeable.
- **fake-host fidelity**: a plugin that behaves differently against a real dsh host may produce a different surface.

A re-run that differs should be reported as a diff, not as a failure of either side.

## Verifying dataset integrity

```bash
# counts and rates must reconcile with the files present
node -e 'const i=require("./data/2026-12-25/index.json");
console.log(i.total, i.judgeable, i.entries.length)'

# allowlist must be recomputable from the index
dsh-observed export allowlist --data data --date 2026-12-25 --min-level L1 --out /tmp/allowlist.json
diff <(jq -S . /tmp/allowlist.json) <(jq -S . allowlist.json)
```

If the numbers do not reconcile, treat the dataset as unverified and open an issue.

## Verifying the bundle's tool registration on a real host

`test/bundle.test.mjs` only proves packaging and registration against a fake host. To check the
published tarball inside a real dsh tree without touching your own profile:

```bash
export DSH_HOME=$(mktemp -d)                       # isolated Harness home
dsh plugin --profile verify add dsh-observed       # installs from the registry
```

Then mount a probe into that profile and boot it — the probe reads the live tool registry back:

```yaml
# $DSH_HOME/profiles/verify/probe.patch.yml   (a `--patch` overlay)
- insert:
    - id: verify-probe
      name: ./probe.mjs
```

```js
// $DSH_HOME/profiles/verify/probe.mjs — print the registered names, then exit
export const name = 'verify-probe';
export const inject = ['tools'];
export async function apply(ctx) {
  await new Promise((r) => setTimeout(r, 3000));   // let the tree settle
  const names = ctx.tools.getAll().map((t) => t.name).filter((n) => n.startsWith('dsh_observed'));
  const ev = ctx.tools.get('dsh_observed_evidence');
  console.log(JSON.stringify({ names, sample: await ev.execute({ spec: 'dsh-plugin-guard@0.1.1' }, {}) }));
  process.exit(0);
}
```

```bash
dsh --profile verify --patch "$DSH_HOME/profiles/verify/probe.patch.yml"
```

A healthy result lists both `dsh_observed_evidence` and `dsh_observed_board` and prints an
`https://nimrtc.github.io/dsh-observed/p/...` line. Last run 2026-12-26 on dsh `0.3.0-rc.4`
(Node 22, Windows 11): 31 tools mounted, both names present, both `execute()` calls returned text.

## Reporting a reproducibility failure

Open a "Reproducibility / evidence dispute" issue with:

- the row (`package@version`, dataset date);
- your stack (distro, kernel, `bwrap`/`strace`, Node);
- your `reproduce` output or the `diff@1` result;
- what you expected and what you got.

See `docs/DISPUTES.md` for how it is handled.
