# dsh-observed

**Declaration vs behavior evidence layer for DeepSeek Harness (dsh) plugins.**

> Status: design phase. This repository currently holds the design document
> (`DESIGN.md`) and a competitive/feasibility assessment (`ASSESSMENT.md`).
> The `0.0.1` npm release is a placeholder reserving the package name;
> the real CLI (`dsh-observed scan <pkg>`) lands with the M0 milestone.

## What this project is

dsh's plugin ecosystem has a discovery layer (the catalog) and static
disclosure tools, but no continuous runtime evidence layer. `dsh-observed`
runs plugins in a sandbox across three phases (install → load → invoke),
with planted canary credentials, and records what was **observed** — never
a safety verdict. Every page follows three sections: `Observed` /
`Not observed` / `Not covered`, each backed by a reproducible command.

See [`DESIGN.md`](./DESIGN.md) for the full design and
[`ASSESSMENT.md`](./ASSESSMENT.md) for the competitive analysis.

## License

Code MIT, data CC0-1.0.
