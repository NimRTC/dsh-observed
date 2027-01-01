# Launch and distribution

Use this document **only after** `docs/PUBLISHING.md` Stage 1 gate is fully green.
Distributing before the gate is how a dataset loses credibility permanently on day one.

The problem this document solves: directories are not audiences. Being listed as one of
~1,800 plugins produces a backlink, not readers. What travels is **one number plus one
readable claim**, not a board.

## 0. Pre-flight

- [x] `docs/PUBLISHING.md` gate 1–10 all pass on the seeding commit (CI green; 54 pass / 7 sandbox-control skips on Windows, controls pass on Linux; 12-item gate enforced by `test/publishing-gate.test.mjs` + `test/leaderboard.test.mjs`; manual spot-checks 6–9 by the release owner);
- [x] the site has a stable entry URL (`https://nimrtc.github.io/dsh-observed/`), and every evidence page
      has a real `<title>`, a one-sentence `<meta description>`, and an Open Graph image
      (`og.svg`, verified after the 2026-12-25 Pages-prefix link fix);
- [x] `docs/TRUST.md`, `REPRODUCIBILITY.md`, `docs/DISPUTES.md` are linked from the entry page,
      not buried (nav + footer on every page);
- [x] the repository About has topic `dsh-plugin` and `package.json` `keywords` contains
      `dsh-plugin` and `deepseek-harness` (verified via GitHub API 2026-12-25);
- [x] nothing in the site or the posts uses a verdict word (`safe`, `unsafe`, `malicious`,
      `blacklist`, `避雷`, `危险插件`) (grep on published site: 0 hits).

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
| `dsh-suite-store-catalog` | **Skipped (2026-12-25)**: requires a plugin *suite* of curated members, not a single evidence tool; see §8 log | suite-level exposure, different path than single plugins |
| Blue-Whale-Harness third-party directory | follow the pattern used by other listed authors | low bar, Chinese audience |

**T+0 — one post, one place, at a time** (never the same text everywhere on the same day)

> **Owner decision, 2026-12-27: the first round is submission only.** No post of any kind goes
> out — not T+0, not T+3, not "just the Discussions thread" — until the owner confirms, after
> looking at the published dataset himself. Submission (T0 table above) is a directory entry that
> points at the repo; a post is a claim about other people's code. The second kind waits.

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

> ⚠️ The old `132 / 18 read a fake credential` hook is **retired**. After PID-level
> toolchain attribution (2026-12-26, `docs/ERRATA.md`), those 18 were npm self-reads:
> **0 plugin-attributed canary touches** in that 200-row dataset. Publishing the old hook
> now would be publishing a retracted number — and it is no longer true of the current
> 1000-row dataset either (see below).

Current truth to cite (dataset `2026-12-28`, subset `1000-two-stratum`, scanner `29030e2`):
1000 runs / 1000 packages · judgeable 900/1000 (90.0%, Wilson 88.0–91.7%; popular 632/700,
redline 268/300) · reached L1 693 · L2 685 · plugin-attributed canary touches **2 specs**
(`.docker/config.json` at invoke; `.npmrc` at load + invoke — path read, cause not
determined) · 46 further rows record npm toolchain `.npmrc` self-reads, attributed
separately · network attempts **57 specs** (localhost 116 attempts, other 46, sandbox_dns 0) ·
not covered **100** (44 imported undeclared host deps, 39 entry import failed, 12 load phase
did not run, 5 missing package).

How to phrase the 2 canary rows — verified at source level 2026-12-26 (see
`docs/EVIDENCE.md` "Three shapes of a canary touch"). Never ship the bare number "2":

> Two rows opened a canary file. Both were config loads, not credential use: one by the `docker`
> CLI itself reading `~/.docker/config.json` while the plugin ran `docker ps`, one by a plugin
> parsing `~/.npmrc` for `prefix=`/`cache=`. Neither sent anything out; neither row shows intent.

- `I ran 1000 DSH plugins in a sandbox with planted fake credentials. Two opened a canary file — both were config loads, neither sent anything out.`
- `What a sandbox can and cannot prove about a dsh plugin`
- `1000 个 DSH 插件沙箱实测：2 个打开了假凭据文件——一个是 docker CLI 在读自己的配置，一个是插件在找 npm 的 prefix`
- `我把 1000 个热门 DSH 插件在隔离环境里跑了一遍，公开每行的原始证据（无结论）`
- `100 行“没跑到”的原因分布：44 个插件导入了自己没声明的宿主依赖`
- `读假 .npmrc 的到底是谁？一次差点误判的归因修正复盘`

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

## 7. Ready-to-post launch copy (dataset `2026-12-28`, verified numbers only)

Post these **one at a time, days apart, retargeted per community** — never the same text
everywhere on the same day (§4.4). Numbers below are the only ones cleared for launch:
1000 runs / 1000 packages · judgeable 900/1000 (90.0%, Wilson 95% 88.0–91.7%; popular
632/700, redline 268/300) · reached L1 693 · L2 685 · plugin-attributed canary touches
**2 specs** · 46 rows record npm toolchain `.npmrc` self-reads separately · network attempts
**57 specs** (localhost 116 attempts, other 46, sandbox_dns 0) · not covered 100 (44 / 39 /
12 / 5 by cause). Cite subset + date + scanner `29030e2` with every rate.

### 首帖 A — 掘金（中文，插件作者向）

标题（任选其一）：

- `1000 个 DSH 插件沙箱实测：2 个打开了假凭据文件——一个是 docker CLI 在读自己的配置，一个是插件在找 npm 的 prefix`
- `我把 1000 个热门 DSH 插件在隔离环境里跑了一遍，公开每行的原始证据`

> DSH 插件有近 1.7 万个（目录里能锁定具体版本的 9140 个），目录和静态声明只能告诉你“作者声称什么”。我做了一个持续维护的运行时证据数据集：把插件放进 bubblewrap + strace 沙箱，分 install / load / register / invoke 四个阶段运行，埋入假凭据（canary），记录实际观察到的文件读取、网络尝试和注册的 tool/event。
>
> 当前数据集（2026-12-28，`1000-two-stratum` = 700 热门 + 300 声明了凭据与网络访问，扫描器 `29030e2`）：1000 个运行，900 个可判定（90.0%，Wilson 95% 88.0–91.7%；热门层 632/700，凭据+网络层 268/300），693 个到达 L1 注册阶段，685 个到达 L2 调用阶段。插件归因的假凭据路径读取 2 个（`.docker/config.json` 在 invoke 阶段、`.npmrc` 在 load 与 invoke 阶段）。这两条我逐行核过源码：一条是插件调 `docker ps` 时 docker CLI 自己在读 `~/.docker/config.json`，一条是插件解析 `~/.npmrc` 里的 `prefix=`/`cache=` 来找全局安装根；两条都没有对外发送，`network.attempts` 为空——路径被读过，但不构成凭据使用。另有 46 行记录的是 npm 工具链自身的 `.npmrc` 读取，已单独标注、不计入插件。沙箱内网络尝试 57 个（localhost 116 次、其他 46 次、sandbox_dns 0 次）。
>
> 1000 行里有 100 行是 Not covered，原因已经机器可读地分类：44 行导入了自己没声明的宿主依赖（`@deepseek-ai/*`）、39 行入口导入失败、12 行装载阶段没跑到、5 行缺包。这些行不计入任何比率，但连同原因一起发布——“没跑到”不等于“有问题”。
>
> 每行只有三节：Observed / Not observed / Not covered，每一行都附一条可复现命令，任何人都能在干净机器上重跑验证。没有评分、没有综合排名、不给结论——Not observed 不是“什么都没做”，Not covered 只是“该阶段没跑到”。
>
> 看板：https://nimrtc.github.io/dsh-observed/
> 覆盖度索引：https://nimrtc.github.io/dsh-observed/leaderboard/
> 方法与信任模型：https://github.com/NimRTC/dsh-observed/blob/main/docs/TRUST.md
>
> 如果你维护的插件行有误，欢迎提 `Evidence dispute` issue，更正会公开记录（含“无变更”结论）。每周日（北京 20:00）自动重扫，行为变化会生成新日期数据集与逐包 diff。
>
> 这些行记录的是 `dsh-observed` 在沙箱中对特定包版本、特定日期的观察。《Not observed》不等于“没有做”，《Not covered》不等于“没有可查”。这里没有任何安全结论、认证或安装推荐，引用前请先复现该行。

### 首帖 B — DSH 官方 Discussions（英文，方法向）

Title: `A continuously maintained runtime-evidence dataset for dsh plugins (1000 rows, reproducible)`

> Hi — I maintain `dsh-observed`, a public dataset of sandbox runtime evidence for dsh
> plugins. The catalog tells you what a plugin declares; this records what a specific
> version *did* when run in a bubblewrap + strace sandbox across install / load /
> register / invoke phases, with planted fake credentials.
>
> Current release (dataset `2026-12-28`, subset `1000-two-stratum`, scanner `29030e2`):
> 1000 runs over 1000 packages, 900 judgeable (90.0%, Wilson 95% 88.0–91.7%; popular
> stratum 632/700, redline stratum 268/300), 693 reached L1, 685 reached L2.
> Plugin-attributed canary touches: 2 specs (`.docker/config.json` at invoke; `.npmrc` at
> load + invoke). Both verified at source level as config loads — the `docker` CLI reading its
> own config while the plugin ran `docker ps`, and a plugin parsing `.npmrc` for `prefix=` /
> `cache=` — with no network attempts from either row. 46 further rows
> separately record npm toolchain self-reads of `.npmrc`. Network attempts in the closed
> sandbox: 57 specs (localhost 116 attempts, other 46, sandbox_dns 0).
> This excludes the 100 unjudgeable/not-covered runs from every rate — they stay
> published with a machine-readable cause (44 imported undeclared host deps, 39 entry
> import failed, 12 load phase did not run, 5 missing package).
>
> Every row is three sections — Observed / Not observed / Not covered — with raw
> `evidence@1` JSON and a one-command reproduce line. No scores, no composite rank,
> no verdicts. Weekly re-scans open a PR that a human reviews against a 12-item gate
> before publishing; corrections go to `docs/ERRATA.md`, never silent edits.
>
> Board: https://nimrtc.github.io/dsh-observed/leaderboard/ · Repo:
> https://github.com/NimRTC/dsh-observed · Trust model: `docs/TRUST.md`
>
> These rows record what `dsh-observed` observed in a sandbox, for a specific package
> version, on a specific date. `Not observed` does not mean "does nothing";
> `Not covered` does not mean "nothing to find". Nothing here is a safety verdict, a
> certification, or an install recommendation. Reproduce a row before relying on it.
>
> If a row about your package looks wrong, please open an `Evidence dispute` issue —
> corrections (including "no change") are published on the record.

### 首帖 C — X / r/DeepSeek（英文短版，不同措辞、不要与 B 同日发）

> I sandboxed 1000 dsh plugins (700 most-downloaded + 300 that declare both credential and
> network access) with planted fake credentials.
> Recent result (2026-12-28, scanner 29030e2): 900/1000 judgeable, 2 plugin-attributed
> canary path reads (.docker/config.json while the plugin ran `docker ps` — the docker CLI read
> its own config; .npmrc parsed for prefix/cache by the plugin itself), both config loads, no
> network from either row, 57 specs with network attempts; 100 rows not covered, each with a
> machine-readable cause. Every row: Observed / Not observed / Not covered + a reproduce
> command. No scores, no verdicts.
> https://nimrtc.github.io/dsh-observed/leaderboard/

### 面向已收录插件作者的自查页文案（放在站点，不私信）

> 查你的包：https://nimrtc.github.io/dsh-observed/ — 搜索包名即可看到该版本那次运行的
> Observed / Not observed / Not covered 三节与原始 JSON。若有误，提 `Evidence dispute`
> issue（`docs/DISPUTES.md`），更正公开留痕。

## 8. Directory submission packet (paste-ready, dataset `2026-12-28`)

Use these verbatim in submission forms. Re-verify form fields at submit time (§6);
do not edit the numbers — if a new dataset ships, regenerate from its `index.json`.

**Verified submission addresses (opened & checked 2026-12-25 — use these, do not guess):**

| Directory | Submit address | Mechanism | Eligible now? |
|---|---|---|---|
| dshplugin.app (DSH Plugin Registry) | https://dshplugin.app/submit (中文: https://dshplugin.app/zh/submit) | Web form: GitHub repo URL (required) + email (optional) + notes (optional). No account. | ✅ Yes — metadata-based, no bundle requirement stated |
| dshopen.org (polang233 index) | https://github.com/polang233/dsh-plugin-index/issues/new?template=plugin-add.yml | GitHub Issue, template `plugin-add.yml`. Needs: public npm release **or pinned 40-char commit**, `dsh.bundle.patch` declared in `package.json` with patch file in the published package, public source + license, clear purpose. Screenshots/logo optional (prioritized). | ✅ Yes — since `0.2.0` the package is a real installable bundle (`dsh.bundle.patch: ./cordis.patch.yml`, entry `lib/plugin.mjs`, patch in `files[]`, verified by `test/bundle.test.mjs`) |
| dshai.org | https://dshai.org/submit (info page, not a form) | **No submission**: add GitHub topic `dsh-plugin` (done 2026-12-25) and/or npm keyword `dsh-plugin` (done). Daily collector, ~24h. The /submit page form only builds a pre-filled GitHub issue for corrections. | ✅ Already triggered — verify listing at https://dshai.org/plugins |
| dsh.pub | https://dsh.pub/en/submit/ | Web form: one GitHub repo URL; auto-validates bundle contract (metadata, patch, entry, README, license), auto-PRs merge. Requires installable DSH bundle at repo root. | ✅ Yes — since `0.2.0` the repo root is a real installable bundle (patch + entry + README + LICENSE all present; `test/bundle.test.mjs` gates packaging) |
| dshplugin.dev | https://dshplugin.dev/submit | Web form: repo URL (required) + email/note (optional). Editorial review. Appears to be a sibling/overlap of dshplugin.app — submit to **one** of the two first. | ✅ Yes, same as dshplugin.app |

> Since `0.2.0` (2026-12-25) this is no longer a gap: the package ships a real
> installable DSH bundle alongside the scanner CLI — `dsh.bundle.patch` in
> `package.json`, `cordis.patch.yml` at the repo root (in `files[]`), and a
> working plugin entry `lib/plugin.mjs` registering `dsh_observed_evidence` /
> `dsh_observed_board`. The bundle only constructs evidence-page URLs from the
> caller's spec; it makes no network calls and emits no verdicts. Packaging and
> fake-host registration are gated by `test/bundle.test.mjs`.

### T0 submission log (2026-12-25, executed)

| Directory | Action | Result |
|---|---|---|
| dshplugin.app | Web form `https://dshplugin.app/submit`, repo + notes from §8 copy | Page reported "This repository is already waiting for review. NimRTC/dsh-observed" — queued for review |
| dsh.pub | Web form `https://dsh.pub/en/submit/`, repo URL | Opened [dsh-pub/dsh-pub#263](https://github.com/dsh-pub/dsh-pub/pull/263) (`[Plugin submission] NimRTC/dsh-observed`); automated bundle checks started |
| dshopen.org (polang233 index) | [polang233/dsh-plugin-index#1310](https://github.com/polang233/dsh-plugin-index/issues/1310) (`[plugin-add] NimRTC/dsh-observed`) | **Listed** — closed as completed the same day; page live at <https://dshopen.org/plugins/dsh-observed/> (`0.2.2`, category *Development & operations*) |
| Blue-Whale-Harness | [leenkcool/Blue-Whale-Harness#351](https://github.com/leenkcool/Blue-Whale-Harness/issues/351) (`收录请求：NimRTC/dsh-observed`) | Open |
| dshai.org | topic `dsh-plugin` + npm keyword already set; no form | **Not listed yet** on `https://dshai.org/plugins?q=dsh-observed` and `?q=NimRTC` as of 2026-12-25 13:00 UTC. Collector is daily; re-check after 48h before assuming it failed |
| dshx.dev | automatic discovery, no submission | No action available; verify listing separately |
| `dsh-suite-store-catalog` | **Not eligible / skipped**: catalog accepts plugin *suites* (bundles of member plugins from the curated awesome-dsh-plugin list), not a single evidence tool. Do not open a PR there |

### Re-check 2026-12-25 13:30 UTC (after the T0 submissions)

| Directory | State now | Next action |
|---|---|---|
| dshopen.org | Issue [polang233/dsh-plugin-index#1310](https://github.com/polang233/dsh-plugin-index/issues/1310) **open, no labels, no comments**; `https://dshopen.org/plugins/dsh-observed/` still 404 → not in the index yet | none — index rebuilds every 6 h, review is manual; re-check 48 h after opening before pinging |
| dsh.pub | PR [dsh-pub/dsh-pub#263](https://github.com/dsh-pub/dsh-pub/pull/263) **open**, bot-submitted, preview deploy succeeded, 0 reviews, 0 labels | none — merge is theirs; re-check 48 h |
| dshplugin.app | queued for review since T0 ("already waiting for review") | none |
| Blue-Whale-Harness | Issue [leenkcool/Blue-Whale-Harness#351](https://github.com/leenkcool/Blue-Whale-Harness/issues/351) open | none |
| dshai.org / dshx.dev | still unlisted | re-check at 48 h, then verify topic spelling `dsh-plugin` before any resubmit |

No submission is blocked on us. The two gaps we controlled are both closed: `assets/icon.png`
(512×512, declared as `package.json` `icon`, present inside the installed tarball) shipped with
`0.2.2`, and the npm metadata now matches the repo (`description`, `keywords`, `engines.node`).

### Re-check 2026-12-26 (dshopen listed, others unchanged)

| Directory | State now | Next action |
|---|---|---|
| **dshopen.org** | **Listed.** Issue [#1310](https://github.com/polang233/dsh-plugin-index/issues/1310) closed as *completed*; page <https://dshopen.org/plugins/dsh-observed/> resolves with `0.2.2`, category *Development & operations*, the runtime-only-URLs caveat in the summary, and all keywords | none. Maintainer said no *discovery-slot* and no hand-made badge, but the site does expose a shields endpoint (`https://dshopen.polang.workers.dev/badge/dsh-observed.json?lang=en` → `label: Open Plugin Market`, `message: listed · ♥ 0`), so the README carries that badge and the README *Install* section links the listing + `index.json` |
| dsh.pub | PR [#263](https://github.com/dsh-pub/dsh-pub/pull/263) still open, 0 reviews, preview deploy succeeded | none |
| dshplugin.app | queued for review since T0 | none |
| Blue-Whale-Harness | Issue [#351](https://github.com/leenkcool/Blue-Whale-Harness/issues/351) open, status *Backlog*, 0 comments | none |
| dshai.org / dshx.dev | both still unlisted, but neither has a form to submit | dshx: note emailed 2026-12-26 (below); dshai: re-check the crawl at 72 h |

**dshai.org** crawls the GitHub `dsh-plugin` topic plus the matching npm keyword, daily, and its
search returns nothing for `dsh-observed` or `NimRTC` as of 2026-12-29 (the repo has had
`dsh-plugin` in `topics` and in npm `keywords` since 2026-12-25). Their own `/submit` page says a
tagged repo appears "within about twenty four hours" and that if it has not appeared "after a
couple of days" the thing to do is open an issue from that page — so this is now a crawl gap,
not a waiting game. The page is served by `dshai-org/dshai.org` (issues enabled, 0 open).
There is **no email address** on the site.

**Filed 2026-12-29:** <https://github.com/dshai-org/dshai.org/issues/1> — asks which filter the
repo fails (stars, downloads, a required `dsh` field shape, allowlist) rather than asking to be
excepted, and offers to change `dsh.bundle.patch` if that is the shape they cannot read.

**plugin.dshx.dev** (the dshx.dev plugin directory) lists a repo when **any** of these holds:
`package.json` declares `dsh.bundle` / `dsh.plugin` / `dsh.profile`, the README carries a runnable
`dsh plugin` install line, or it is a monorepo sub-package. We satisfy the first two. Its own page
states the data was last synced **2026-11-18** — still the newest date on `/about/` when
re-checked 2026-12-29, so the whole directory has been frozen for six weeks, not just slow.

**The dshx.dev email channel does not exist.** The note sent 2026-12-26 from `realdesktop@163.com`
bounced: *"连接对方邮件服务器失败或超时"*. `dig`/`Resolve-DnsName` for `dshx.dev` returns A records
(Cloudflare) and **no MX at all**, `dsh.pub` likewise, while `dshai.org` has two Spaceship MX hosts.
A domain with no MX has no mailbox, so `ai@dshx.dev` was never deliverable and retrying cannot
work; the address had been inferred from site copy rather than tested. Recorded here so nobody
spends another round on it.

**dsh.pub is archived.** `dsh-pub/dsh-pub` reports `archived: true` with the description
"Archived DeepSeek Harness plugin registry. The website is offline and plugin submissions are
closed." PR #263 is therefore still `OPEN` with 0 reviews and will stay that way; its only comment
is a Cloudflare deploy bot. Nothing to wait for.

```text
主题：收录请求：NimRTC/dsh-observed（DSH 插件导航）

你们好，

想请站点在下一轮同步时收录 NimRTC/dsh-observed（也请确认它是否已进入采集队列）：
https://github.com/NimRTC/dsh-observed

它是 DSH 插件沙箱运行时证据数据集：在 bubblewrap + strace 里按 install/load/invoke 分阶段跑插件、
埋假凭据，逐包输出 Observed / Not observed / Not covered，每行附一条可复现命令，不给安全结论。
npm 包 dsh-observed@0.2.2 含可安装 bundle（package.json 声明 dsh.bundle.patch、根目录
cordis.patch.yml），README 给出 `dsh plugin --profile web add dsh-observed`；站点
https://nimrtc.github.io/dsh-observed/ ，分类建议 security / 开发运维。

按你们「收录标准」的三条，前两条（dsh.* 清单字段、可执行安装命令）都满足；如果采集脚本只认
`dsh.bundle` 这种标量写法，而我们用的是 `dsh.bundle.patch`，麻烦告知字段形态，我们改。

另外一个小问题：站点「关于」页写的数据更新是 2026-11-18，如果同步周期是月级，我们下个月再来
看，不催。

谢谢！
NimRTC
```

### How a release is cut

Publishing does not depend on a person with a 2FA token any more:

1. bump `package.json` `version` and update the docs that name a version;
2. `git tag v<version> && git push origin v<version>`;
3. `.github/workflows/release.yml` runs the control tests, refuses to continue if the tag does not
   equal the package version, and publishes with `--provenance` through npm **Trusted Publishing**
   (the job's OIDC token is exchanged for a short-lived credential — no long-lived secret in the
   repo, in Actions, or on a laptop).

Trusted Publishing is the successor to the bypass-2FA token that published `0.2.2`, because npm
restricts those tokens for direct publishing from January 2027. It requires the npm package settings
to name this repository and this workflow file (`release.yml`) once; after that any `v*` tag
publishes. Until that setting exists, a tag push fails at the publish step and nothing is shipped —
so the workflow is safe to have in place before the setting is flipped.

Status of that one-time setting:

- **2026-12-25**: npm refused the request. `Set up new trusted publisher connection` → password re-confirm →
  the "Two-Factor Authentication" account wizard (only a security key / passkey offered). The account had no 2FA
  method registered, so nothing was created.
- **2026-12-26**: account 2FA is now enabled (security key registered on the workstation, recovery codes issued).
  The remaining step is creating the connection itself in the package settings.
- **Environment constraint learned the hard way**: WebAuthn registration does not work from the built-in
  automation browser — the platform prompt is dismissed as a non-human gesture and npm reports
  "Device registration failed". It has to be done from a normal Chrome/Edge window (or a phone passkey).
  Editing the connection later still works from automation, because no WebAuthn step is involved.
- **2027-01-01**: the security key `runshine-2f` was unreachable from either machine, so the account was
  opened with recovery codes. npm then put it in read-only mode for 72 hours — the notice names the end of
  the hold exactly: **2027-01-04 14:24 UTC**. During the hold logging in, installing and *adding a new 2FA
  method* are allowed, but publishing, creating tokens and **changing package settings are not**, so
  creating the connection fails silently (the form returns to `Select your publisher` with no error).
  That is why the connection still does not exist. A second key, `runshine-laptop` (Windows Hello on the
  workstation's TPM), was registered inside the window, so the hold can be left to expire instead of
  burning another recovery code and restarting the clock.
- **How the connection gets created**: with npm ≥ 12 the package settings page is not the only path.
  `npm trust github dsh-observed --repo NimRTC/dsh-observed --file release.yml --allow-publish` creates the
  same connection from the CLI (it authenticates through the browser, so the Windows Hello key covers it),
  and `npm trust list dsh-observed` reads it back. Both were unavailable here only because the account was
  suspended — neither is a missing capability.

Nothing else is pending on our side. The workflow stays inert until the connection exists, and the old
bypass-token path is already gone — the granular token expired 2026-12-31 — so between now and the end of
the hold nothing can be published by any route. That is the honest state: `0.3.0` is committed
(`742f8700`, `package.json` = `0.3.0`) and deliberately **untagged**, because a `v0.3.0` tag pushed today
would fail at the publish step. The tag is cut after the connection is read back with `npm trust list`.

**Common fields (all directories):**

| Field | Value |
|---|---|
| Name | `dsh-observed` |
| Repo URL | https://github.com/NimRTC/dsh-observed |
| Homepage / live board | https://nimrtc.github.io/dsh-observed/ |
| Coverage index | https://nimrtc.github.io/dsh-observed/leaderboard/ |
| npm | https://www.npmjs.com/package/dsh-observed (`dsh-observed@0.2.2`, installable DSH bundle, `engines.dsh` + `engines.node` declared, icon published) |
| License | Code MIT · Data CC0-1.0 |
| Topics / keywords | `dsh-plugin`, `deepseek-harness`, `dsh`, `plugin-audit`, `sandbox`, `evidence` |
| One-liner | Sandboxed, phase-by-phase runtime evidence for dsh plugins. Observed / Not observed / Not covered. Every row re-runnable with one command. Never a safety verdict. |

**dshplugin.app — Submit Plugin form:**

- Plugin / repo URL: `https://github.com/NimRTC/dsh-observed`
- Description: *Continuously maintained public dataset of sandbox runtime evidence for
  DeepSeek Harness plugins (bubblewrap + strace, install/load/register/invoke phases,
  planted fake credentials). Current release `2026-12-28` (`1000-two-stratum`, scanner
  `29030e2`): 1000 runs / 1000 packages, 900 judgeable, 693 reached L1, 2 plugin-attributed
  canary path reads (cause not determined), 57 specs with network attempts, 100 rows
  not covered with machine-readable causes. Every row links raw `evidence@1` JSON (CC0) and
  a one-command
  reproduce line. No scores, no composite rank, no safety verdict — `docs/TRUST.md`.
  Happy to be consumed as an upstream evidence field for your security signals; no
  listing-only entry needed.*
- Category / tags: `security` / `audit` / `evidence` (pick closest in form)

**dshopen.org (polang233 index) — GitHub 收录申请:**

- 仓库：`https://github.com/NimRTC/dsh-observed`（公开源码 + npm `dsh-observed` + MIT/CC0 许可）
- 一句话：DSH 插件沙箱运行时证据数据集——每行 Observed / Not observed / Not covered，附可复现命令，不给安全结论。
- 看板：https://nimrtc.github.io/dsh-observed/ · 覆盖度索引：https://nimrtc.github.io/dsh-observed/leaderboard/
- 当前数据：2026-12-28，subset `1000-two-stratum`，1000 行（judgeable 900/1000，L1 693，插件归因 canary 路径读取 2，网络尝试 57 个 spec，未覆盖 100 行附原因）。每周日自动重扫出 PR，人工过 12 项发布门禁后才发布新日期数据集。
- 申请 badge 与「发现」页索引位；数据源 JSON：`data/<date>/index.json`（`dataset@1`，CC0）。

**dshai.org / dshx.dev:** no form — topics + npm keywords already set (2026-12-25);
verify listing within ~24h (dshai.org daily pass) / automatic discovery (dshx.dev).
If unlisted after 48h, check topic spelling `dsh-plugin` before resubmitting anywhere.

**Pitch to peer vetting projects (DM/email, one at a time):**

> Hi — I maintain `dsh-observed` (https://github.com/NimRTC/dsh-observed): a weekly,
> CC0 dataset of sandbox runtime evidence for dsh plugins (`evidence@1` JSON per
> package@version, with a reproduce command per row). Current release 2026-12-28,
> 1000 rows over 1000 packages (900 judgeable). No verdicts/scores on my side — just
> observed facts you could surface as
> an upstream field next to your existing signals. Open to a data-format conversation
> if useful; no action needed otherwise.
