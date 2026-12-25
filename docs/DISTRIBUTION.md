# Launch and distribution

Use this document **only after** `docs/PUBLISHING.md` Stage 1 gate is fully green.
Distributing before the gate is how a dataset loses credibility permanently on day one.

The problem this document solves: directories are not audiences. Being listed as one of
~1,800 plugins produces a backlink, not readers. What travels is **one number plus one
readable claim**, not a board.

## 0. Pre-flight

- [ ] `docs/PUBLISHING.md` gate 1–10 all pass on the seeding commit;
- [ ] the site has a stable entry URL (custom domain or `*.github.io`), and every evidence page
      has a real `<title>`, a one-sentence `<meta description>`, and an Open Graph image;
- [ ] `docs/TRUST.md`, `REPRODUCIBILITY.md`, `docs/DISPUTES.md` are linked from the entry page,
      not buried;
- [ ] the repository About has topic `dsh-plugin` and `package.json` `keywords` contains
      `dsh-plugin` and `deepseek-harness`;
- [ ] nothing in the site or the posts uses a verdict word (`safe`, `unsafe`, `malicious`,
      `blacklist`, `避雷`, `危险插件`).

Topic + keyword are the collection trigger for at least one registry, which re-scans daily
(dshai.org). Skipping them breaks every downstream channel.

## 1. The three shippable units

Ship these, not the board:

| Unit | Audience | Rule |
|---|---|---|
| **One chart**: canary touches and network attempts split by phase (install / load / register / invoke) | people who scroll | caption must say "path was read; cause not determined" |
| **One command**: `dsh-observed scan <pkg>@<ver> --json` + "any row above can be re-run" | people who doubt | must work verbatim from a clean machine |
| **One method page**: `docs/TRUST.md` | people who will cite you | this is the safety net when someone attacks the framing |

Each unit answers a different reader. A board answers none of them on its own.

## 2. Sequence

**T0 — land the listing floor (no announcement yet)**

| Channel | Action | Note |
|---|---|---|
| dshai.org registry | topic `dsh-plugin` + npm keyword, nothing else | collector runs daily, ~24h to appear |
| dshx.dev (中文社区目录) | nothing to submit; automatic discovery of public repos | only works if the repo is public and described |
| dshplugin.app | Submit Plugin with the repo URL | closest neighbour: they publish "security signals" — pitch the evidence files as a data source, not as another listing |
| dshopen.org / polang233 plugin index | GitHub 收录申请 (public source + npm + license) | 6-hour refresh, can be added as an index source in DSH's 发现 page; offers a badge |
| `dsh-suite-store-catalog` | PR into the data repo | suite-level exposure, different path than single plugins |
| Blue-Whale-Harness third-party directory | follow the pattern used by other listed authors | low bar, Chinese audience |

**T+0 — one post, one place, at a time** (never the same text everywhere on the same day)

1. DSH official GitHub Discussions — post as *method + preview dataset*, never as a ranking.
2. dshx.dev community entry — Chinese, links the chart and the method page.
3. One Chinese technical post (掘金 first: plugin authors live there, feedback is fast).
4. One English post (X or r/DeepSeek) — different framing, not a translation.

**T+3 to T+7**

- 阿里云开发者社区 / 人人都是产品经理 / 少数派: same body, angle retargeted at
  "should I install this plugin" readers, no syscalls.
- Approach the adjacent projects that already do plugin vetting (`find-dsh-plugins`-style
  evidence grading, dshplugin.app security signals) and offer the dataset as an upstream field.
  One integration beats ten posts: it puts the evidence inside someone else's flow.

**Ongoing**

Every new `data/<date>/` is a new reason to post. One launch and silence reads as dead.

## 3. Copy blocks

Titles — pick one, never combine with a verdict:

- `I scanned 132 DSH plugins: 18 read a fake credential I planted. I am not calling them unsafe.`
- `What a sandbox can and cannot prove about a dsh plugin`
- `132 个 DSH 插件，18 个读了我放的假密钥——但我不说它们不安全`
- `读假 .npmrc 的插件，是恶意还是正常配置？`

One-liner:

> Sandboxed, phase-by-phase runtime evidence for dsh plugins. Observed / Not observed / Not covered.
> Every row re-runnable with one command. Never a safety verdict.

Mandatory disclaimer, verbatim, in every post and on every board page:

> These rows record what `dsh-observed` observed in a sandbox, for a specific package version,
> on a specific date. `Not observed` does not mean "does nothing"; `Not covered` does not mean
> "nothing to find". Nothing here is a safety verdict, a certification, or an install
> recommendation. Reproduce a row before relying on it.

Author-facing line (put on the site, never in a DM to each author):

> If a row about your package is wrong, open an `Evidence dispute` issue — see `docs/DISPUTES.md`.
> Corrections are published, including "no change" decisions.

## 4. Do not

1. **Do not mass-message scanned authors.** "Your plugin was flagged" is harassment and a legal
   risk, and it converts a neutral dataset into an accusation. Publish a self-service lookup page.
2. **Do not use 黑名单 / 避雷 / 危险 / 不安全 in any headline.** The moment you sound like a judge,
   the first rebuttal takes the whole project down, because you never had adjudication authority.
3. **Do not announce once.** Distribution here compounds per dataset date, not per project launch.
4. **Do not post the same text across five communities the same day.** It reads as spam and gets
   removed; space it, retarget the angle.
5. **Do not lead with the tool.** Lead with the number and the honest limit; the tool is the footnote.

## 5. Measurement

| Signal | Where | What it actually means |
|---|---|---|
| Referrals from `dshx.dev`, `dshplugin.app`, juejin | site analytics | a directory reader actually clicked through |
| npm weekly downloads moving off 0 | npm | someone installed, not just read |
| Unprompted citations of a number (`judgeable`, `canary`, package name) | web search | the dataset is being used as a source |
| First dispute issue | GitHub | someone took the row seriously enough to contest it — the strongest early signal |
| Discussions replies asking "how do I run this on package X" | GitHub | reproducibility is legible |

Do **not** measure stars. In this ecosystem a neighbouring 21-star exporter and a 0-star dataset
are both inside the noise band; stars measure arrival, not use.

## 6. Channel facts (verified 2026-12-25, re-check before use)

| Channel | State at verification |
|---|---|
| dshai.org | registry collects itself from GitHub topic `dsh-plugin` / npm keyword, daily pass, ~24h to appear |
| dshx.dev | Chinese community + plugin directory, automatic discovery, no submission form; points dev questions to official Discussions |
| dshplugin.app | independent registry, Submit Plugin form, publishes metadata analysis and "security signals" |
| dshopen.org (polang233 index) | ~1,803 plugins listed, 6-hour refresh, GitHub 收录申请, badge for listed repos |
| dsh-suite-store-catalog | suite submissions via PR, separate from the plugin repo |
| Blue-Whale-Harness | third-party directory, Chinese, low submission bar |
| Media precedent | a "we dissected 11k dsh plugins / no governance" piece was syndicated by 新浪财经 — the governance angle is editorially proven |

These channels change. Re-verify links and mechanics before a launch post; do not copy this
table into a press kit without re-checking.
