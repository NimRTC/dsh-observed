# dsh-observed · 竞品与可行性评估

> 日期：2026-12-25（命名核查同日补充，项目已由原拟名 `dsh-audit` 改名为 `dsh-observed`，见 §7）
> 评估对象：`DESIGN.md` v0.1（一句话定位：dsh 插件生态的「声明 vs 行为」公开证据层）
> 评估方法：通读设计文档 + GitHub API / npm / 官网实时核查竞品（星数、最近推送时间、实际能力边界）
> 状态：评估时项目仅有一份 `DESIGN.md`，零代码。下文所有竞品数据均为 2026-12-25 当日实查。

---

## 1. 结论先行

**值得做，但理由不是「没人做」——这个说法只在很窄的定义下成立。**

- 按设计文档的完整形态（DSH 专属 + 三相位 + L1/L2 fake host + 全量持续数据集 + 证据页/版本 diff），确实没人做完。
- 但「动态沙箱扫描插件」这件事本身，DSH 生态里已经有至少 3 个项目在做，MCP 生态里有 4–5 个做得同样深甚至更深的项目。
- 真正的空白是「**持续运营的数据集**」，不是「会跑的沙箱」。这个区别决定成败的关键不在代码，而在能不能每周雷打不动跑批、跑满半年。

一句话：**空白是真的，但空白的原因是这件事苦、脏、且没有即时回报——不是因为别人没想到。做，就按「数据产品」而不是「扫描工具」来做，并接受它只有在持续更新半年以上时才有价值。**

---

## 2. 核查设计文档的论点

### 2.1 成立的部分

| 设计文档的说法 | 核查结果 |
|---|---|
| 目录有 17,144 条插件 | ✅ 成立。`dsh-plugin-catalog`（npm）确为 17,144 条、周下载 67,713，版本 `2026.1224.39984`，CC0-1.0 |
| 目录源头活跃 | ✅ [awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 有 27,079★、12,493 fork、975 个 open issue，2026-12-24 还在推送 |
| 静态披露已有人做 | ✅ [liuwenji007/dsh-trust-check](https://github.com/liuwenji007/dsh-trust-check)（5★，2026-12-02 仍在推）等多个项目在做单机静态扫描 |
| 国外同类是单次工具 | ✅ [Snyk agent-scan](https://github.com/snyk/agent-scan)、[Cisco mcp-scanner](https://github.com/cisco-ai-defense/mcp-scanner)、`codex-plugin-scanner` 都是「扫一次出一份报告」，没有证据页 + 版本 diff 的持续形态 |
| 1,297 条「读凭据 AND 有网络」是最危险的一类 | ✅ 逻辑成立且是本项目最有价值的切入子集（见 §5 收窄首发范围的建议） |

### 2.2 不成立 / 被夸大的部分：「运行时证据几乎空白」

DSH 专属的动态 / runtime 审计已经有人在做，只是都很年轻、星数很低、活跃度不稳定：

| 项目 | 形态 | 动态能力 | 星 / 最近推送 |
|---|---|---|---|
| [easygame921/dsh-safety](https://github.com/easygame921/dsh-safety) | DSH 插件安检仪（MCP 服务器） | 静态 AST + **动态沙箱试运行**：受限子进程、HOME 重定向、网络黑洞、超时强杀、静态×动态交叉验证，自称真实插件动态加载率 5/6 | 3★ / 2026-08-16（推过一天后停更四个月，疑似做完即弃） |
| [kipozannaki/DSH-PDR-Plugin](https://github.com/kipozannaki/DSH-PDR-Plugin) | Plugin Detection and Response | 不造 fake host，改用 **preload 钩子在真实宿主内**做 per-plugin 归因（ALS + stack walk），含 boundary judge、block 模式、update guard、审计导出（JSON/Markdown/SARIF） | 3★ / 2026-11-14 |
| [wulun811/dsh-plugin-vet](https://wulun811.github.io/dsh-plugin-vet/) | Trust layer | R1–R20 静态规则 + runtime sentinel（监视危险操作并归因到插件） | 4★ / 2026-12-13 |
| [jkrandom-sudo/dsh-plugin-audit](https://github.com/jkrandom-sudo/dsh-plugin-audit) | 静态画像 + runtime sentinel | 工具调用碰凭据/未知主机时触发审批询问 | 5★ / 2026-09-11 |
| `dsh-clinic` | 插件完整性与运行时健康诊断 | 四层检查含动态沙箱 smoke test | — / 2026-11-05 上架 |

MCP 生态更卷（对象不是 DSH，但技术路线同源，是直接的方法论竞品）：

| 项目 | 形态 | 动态能力 | 星 / 最近推送 |
|---|---|---|---|
| [BhaveshThapar/mcp-audit](https://github.com/BhaveshThapar/mcp-audit) | 运行时审计 harness | Docker + strace + canary 凭据跑了 70 个 MCP server，发布 per-server behavior manifest；路线图含 tool-call tracing、版本 diff、manifest feed——但只推了一天 | 9★ / 2026-07-08 |
| [dl-portfolio/plugin-audit](https://github.com/dl-portfolio/plugin-audit) | 全流水线审计 CLI | ~50 个诱饵凭据 honeypot runtime + strace/inotify + 网络 sinkhole + LLM 复审三信号，含 install/run/run-darwin 三相位 | 1★ / 2026-12-03 |
| [shreyasudupi/hermes-plugin-detonator](https://github.com/shreyasudupi/hermes-plugin-detonator) | 插件引爆器 | 沙箱容器 + 独立 tracer 容器 + 假互联网，防插件篡改自身审计结果，检测凭据外传的编码变体 | 0★ / 2026-12-01 |
| [adudley78/credenzo](https://github.com/adudley78/credenzo) | 持续安全扫描器（原 mcp-audit） | 最接近「持续」概念：daemon 模式（`watch`/`shadow --continuous`）、每周签名 OSV 喂送、Claude Code 插件扫描与漂移检测；但仍以静态为主，对象非 DSH | 10★ / 2026-12-23 |

静态侧的同类（供对照，非直接竞品）：

| 项目 | 说明 | 星 / 最近推送 |
|---|---|---|
| [liuwenji007/dsh-trust-check](https://github.com/liuwenji007/dsh-trust-check) | 静态能力披露：权限、注入、来源、安装脚本；带分数（红线封顶 49 分） | 5★ / 2026-12-02 |
| [Eligahyu/dsh-sentinel-scanner](https://github.com/Eligahyu/dsh-sentinel-scanner) | 51 条启发式规则 + AST 污点分析，输出 0–100 风险分与 safe/review/risky/dangerous 判定，含 CLI/插件/GitHub Action | 8★ / 2026-12-14 |
| [toryn899/dsh-plugin-trust](https://github.com/toryn899/dsh-plugin-trust) | 信任卡：声明 vs 静态可达面对比、版本绑定评审、高风险插件自动 quarantine | 1★ / 2026-12-20（新建） |
| [drscrewdriver/dsh-perm-gate](https://github.com/drscrewdriver/dsh-perm-gate) | 实时权限门（P0–P4 裁决链），属「阻断」路线，设计文档已明确不做 | 13★ / 2026-12-19 |

**模式判断**：13+ 个竞品星数最高 13★，多个只推了一天便停更。实际竞争对手不是做得更好的团队，而是一批「做完即弃」的周末项目——随时可能醒来，但大概率不会醒来。本项目唯一的胜负手是活得久。

### 2.3 设计文档细节核查

- `DESIGN.md` 给出的 20 包抽样结论（`judgeable_rate = 12/20`、可判定子集 0 次红线复现）样本量不足以对外发布，设计文档自己也已标注「95% CI 0–24%」——这点判断是诚实的。
- 需要警惕：L0-only 的证据价值很低。`import` 成功只能证明「没在加载期读 canary」，插件的真实行为（尤其恶意行为）大概率在 invoke 相位触发。**没有 L1/L2，「未观测到」接近于「没测到」，不能对外发布任何排行榜。**

---

## 3. 值不值得做：五维度评分

| 维度 | 评级 | 理由 |
|---|---|---|
| 差异化 | 强 | 三段式（Observed / Not observed / Not covered）、不给安全结论、公开 `judgeable_rate`、7 天异议期、版本 diff、CC0 数据集——这套责任设计比满地 0–100 分评分（`dsh-sentinel-scanner`、`dsh-trust-check`）高一个层级；「历史时间序列」作为可积累资产的判断是对的 |
| 需求强度 | 中偏弱 | 插件 = 与宿主同权限的任意代码，目录 README 里自己挂了 WARNING，说明用户当前对风险基本无感。证据：目录本体 27,079★，所有审计工具加起来不到 50★。用户想装插件时想的是「能不能装上」，不是「能不能审计」。设计文档设想的企业准入场景，目前没有任何真实用户信号 |
| 技术可行性 | 中 | L0 已验证 60% 可加载。难点全在 L1/L2 fake host：`@deepseek-ai/cordis`、`schemastery`、`dsh-llm`、`dsh-mcp-client` 等宿主包的版本矩阵（0.1.5 / 0.2.x / 0.4.0-alpha）没有现成答案，设计估的「L1 一周、L2 两周」偏乐观。值得重新评估 PDR 式 preload 路线（在真实宿主内钩子归因），它绕开了 fake host 保真问题，可能成本更低、覆盖更真 |
| 持续运营成本 | 高 | 首轮全量 8–30 小时、周更约 3 小时、落盘约 150GB、WSL vhdx 迁移、每日冒烟、7 天异议流程……这是要养一年的数据产品，不是一个发布即完的工具。大多数竞品的死法正是死在这里 |
| 商业价值 | 低 | MIT + CC0 + 不做判定，等于亲手放弃所有收费点；唯一可收费的形态是企业 CI allowlist 托管服务，但设计里只占 M3 一行。做这个项目的回报是开源影响力 / 个人品牌，不是收入——想清楚再投入 |

---

## 4. 风险清单（与设计文档 §10 互补）

| 风险 | 说明 | 对策 |
|---|---|---|
| 「没人做」是误判 | DSH 专属动态审计已有 3+ 项目，MCP 侧技术路线已被验证并有路线图与本项目高度重合（版本 diff、manifest feed） | 对外叙事只讲「持续数据集 + 证据页 + diff 的运营形态」，不讲「发明沙箱扫描」 |
| 覆盖率陷阱 | L0-only 样本里 12/12 无违规，结论强度≈没测；L1 做不出则整个产品不成立 | 首发前设硬门槛：红线子集 `judgeable_rate` ≥ 50% 才允许公布数据（见 §5） |
| 无分发渠道 | 目录站一家独大（27k★），审计类项目普遍 0–13★、无人问津；自建站点没有导流就是第 14 个 0★ 仓库 | 优先谈证据页挂到目录站（给 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 提 issue/PR），这是生死项 |
| 运营疲劳 | 周更 + 异议处理是无限期义务，个人项目最常见的死亡原因 | 缩小首发范围（见 §5）、自动化优先、把「不更新」设计成可预期状态而非烂尾 |
| 大厂扩容 | Cisco/OpenAI 若把 MCP 侧能力扩到 DSH | 拼速度与数据积累，资产是历史时间序列（设计文档判断成立） |
| 责任风险 | 被指污名化插件作者 | 沿用设计：三段式、7 天异议、只描述观测、不聚合评分 |

---

## 5. 建议：两周生死测试（砍掉「全量」叙事后再冲 M2）

不要按路线图直接冲全量。先用两周验证两个 kill 条件：

### Kill 条件 1：M1 可判定率

- 取红线子集（「读凭据 AND 有网络」那 1,297 条）中下载量最高的一批（建议 100–200 包），跑 L1 fake host（或评估 preload 路线）。
- 门槛：`judgeable_rate` 若到不了 50%，且没有清晰的提升路径，fake host 路线应改换 preload 路线或降级产品目标（例如只做 L0+L1 证据层，明确标注覆盖缺口）。
- 对照实验（`ctl-evil` / `ctl-clean`）必须先进 CI，这是设计文档定下的唯一质量红线，保持不变。

### Kill 条件 2：分发预研

- 直接给 [awesome-dsh-plugin/awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 提 issue/PR，谈证据页 / 数据集挂进目录站的可能形态。
- 十几个竞品全死在没人看；没有目录站导流，自建站点不成立。此项应在写站点代码之前完成。

### 范围收窄建议

- 首发从「全量 5,528 子集」收窄到「高下载 × 红线」几百包：证据密度先赢过覆盖率，版本 diff 只对这几百包做。
- 跑通「每周更新 + 异议处理」运营闭环三个月后，再谈全量。

### 路线修订建议（相对 DESIGN.md §7）

| 阶段 | 原计划 | 修订建议 |
|---|---|---|
| M0 | CLI 骨架 + evidence-v1 + 单包 L0 scan + 对照实验进 CI（2 天） | 保持；并行启动 Kill 条件 2 的分发预研（提 issue 不占开发时间） |
| M1 | host profiles + L1 fake host + 200 包跑通（1 周） | 改为「fake host vs preload 路线对比验证」：200 包同时测两条路线，用 `judgeable_rate` 和保真度选型；时间预算放宽到 2 周 |
| M2 | L2 调用驱动 + 全量跑批 + 站点 v1（2 周） | 范围改为红线×高下载几百包；L2 只对可判定包做；站点若谈不进目录站，则先做数据集 + 证据页静态站，不投入榜单 UI |
| M3 | CI 集成、allowlist 导出、周更自动化、版本 diff（1 周） | 保持；但周更自动化应在 M2 阶段就落地，否则 M3 的「企业可用」无从谈起 |

---

## 6. 最终判断

| 问题 | 回答 |
|---|---|
| 是不是确实 GitHub 上没人做？ | **完整形态（持续全量数据集 + 证据页 + 版本 diff）没人做；但动态沙箱扫描插件这件事，DSH 侧已有 3+ 项目、MCP 侧已有 4–5 个同路线项目。「没人做」应修正为「没人持续做」。** |
| 值不值得做？ | **有条件值得**：条件是 (1) 两周验证过 L1 可判定率与分发渠道；(2) 按数据产品而非扫描工具立项，能接受半年以上的持续运营；(3) 不以商业回报为目的。若任一条件不满足，建议降级为「个人实验工具」定位，不要对外承诺数据集与榜单。 |

---

## 附：竞品数据快照（2026-12-25 实查）

DSH 生态：

- 目录：[awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin) 27,079★ / 12,493 fork / 975 issues，2026-12-24 推送；`dsh-plugin-catalog` npm 版 17,144 条、周下载 67,713。
- 静态披露：[dsh-trust-check](https://github.com/liuwenji007/dsh-trust-check) 5★（2026-12-02）。
- 动态沙箱：[dsh-safety](https://github.com/easygame921/dsh-safety) 3★（2026-08-16）、[DSH-PDR-Plugin](https://github.com/kipozannaki/DSH-PDR-Plugin) 3★（2026-11-14）、[dsh-plugin-vet](https://wulun811.github.io/dsh-plugin-vet/) 4★（2026-12-13）。
- 静态+runtime sentinel：[dsh-plugin-audit](https://github.com/jkrandom-sudo/dsh-plugin-audit) 5★（2026-09-11）、[dsh-sentinel-scanner](https://github.com/Eligahyu/dsh-sentinel-scanner) 8★（2026-12-14）、[dsh-plugin-trust](https://github.com/toryn899/dsh-plugin-trust) 1★（2026-12-20）。
- 阻断路线（非竞品）：[dsh-perm-gate](https://github.com/drscrewdriver/dsh-perm-gate) 13★（2026-12-19）。

MCP / 通用生态：

- [BhaveshThapar/mcp-audit](https://github.com/BhaveshThapar/mcp-audit) 9★（2026-07-08，70 个 server 一次性跑批 + manifest，路线图含版本 diff 与 feed）。
- [dl-portfolio/plugin-audit](https://github.com/dl-portfolio/plugin-audit) 1★（2026-12-03，honeypot + sinkhole + LLM 三信号）。
- [shreyasudupi/hermes-plugin-detonator](https://github.com/shreyasudupi/hermes-plugin-detonator) 0★（2026-12-01，外部 tracer 防篡改）。
- [adudley78/credenzo](https://github.com/adudley78/credenzo) 10★（2026-12-23，持续 daemon + 每周签名喂送）。
- [Snyk agent-scan](https://github.com/snyk/agent-scan)、[Cisco mcp-scanner](https://github.com/cisco-ai-defense/mcp-scanner)：单次扫描工具，无持续数据集。

---

## 7. 命名核查与改名决策（2026-12-25 补充）

结论：**原拟名 `dsh-audit` 不合适，改名为 `dsh-observed`。** 项目尚处设计期、无代码与数据消费者，现在改名成本最低（仅需同步文档中的 CLI 命令与 `dsh-observed/evidence@1` schema 字符串，`DESIGN.md` 已同步修订）。

### 7.1 `dsh-audit` 的三个硬伤（npm registry + GitHub API/search 实查）

1. **npm 名已被占用，且占名者定位与本项目正好相反**：`dsh-audit`（v0.5.2，2026-08-17 创建，周下载 189）属于 [863683348/dsh-plugin-audit](https://github.com/863683348/dsh-plugin-audit)：全生态插件体检，0–100 健康分 + A–D 评级 + 安全否决 + 榜单。`npx dsh-audit scan` 会装到别人的「打分判官」工具上；本项目的非目标（不判定、不评分、不聚合）在 npm 上发不出来，scope 名在传播中仍会被混淆为无 scope 的原名。
2. **GitHub 同名至少还有三家**：[Shark00I/dsh-audit](https://github.com/Shark00I/dsh-audit)（Audit Console，S–D 分级 + runtime monitor，已被 awesome-dsh-plugins 的 safety-approvals 列表收录）、[MarcoG-h/dsh-audit](https://github.com/MarcoG-h/dsh-audit)（被动会话数据流审计探针）、[weft-audit/dsh-audit](https://github.com/weft-audit/dsh-audit)（子智能体评分官）；另有 scope 占用的 `@fuxi-ailabs/dsh-audit`（SIFT 适配器）。搜 `dsh-audit` 出来的全是竞品，名字想借的可发现性已归别人。
3. **语义与定位冲突**：本生态里 "audit" 已约定俗成 = 打分 / 定级 / 判官（占名者、Shark00I、sentinel 皆是此路数）。本项目的核心差异化恰是拒绝判定、只做 Observed / Not observed / Not covered 的证据层；叫 `dsh-audit` 等于挂着不兑现的招牌。`dsh-` 前缀本身无问题（生态惯例），问题只在 `audit` 一词。

### 7.2 备选名实查（2026-12-25，npm registry + GitHub search/API）

| 候选名 | npm | GitHub 同名 | 判断 |
|---|---|---|---|
| `dsh-observed` | ✅ 空闲 | 仅 1 个不相关仓库 `iimaguest/dsh-fs-observed-replay`；GitHub 用户名/org `dsh-observed` 空闲（复核通过） | **已选定**：呼应三段式第一段，短、独特、不承诺判定 |
| `dsh-tracecard` | ✅ 空闲 | ✅ 0 个 | 次选（若 `dsh-observed` 后续被占）：呼应单插件证据页核心资产 |
| `dsh-behavior-evidence` | ✅ 空闲 | ✅ 0 个 | 保底：字面准确但长，口头/域名传播吃亏 |
| `dsh-behavior` | ✅ 空闲 | 7 个相近名（behavior-guard 等） | 太泛，易撞通用行为分析类项目 |
| `dsh-evidence` / `dsh-witness` / `dsh-claimcheck` / `dsh-provenance` | ❌ 均已被占（含 0.0.1 占位包） | `dsh-evidence` 65 个同名 | 出局 |

### 7.3 锁名待办

npm 显示空闲只代表此刻无人发布，**不等于已保留**。越拖越不保险——`dsh-evidence` 等相近名连 0.0.1 占位都有人抢，说明本生态的域名/包名竞争已经很激烈。

实际执行结果（2026-12-25）：

| 资产 | 状态 | 说明 |
|---|---|---|
| GitHub 仓库 | ✅ 已占 | [NimRTC/dsh-observed](https://github.com/NimRTC/dsh-observed) 已建并推送 `DESIGN.md`/`ASSESSMENT.md`/`README.md`/`package.json`（登录账号 `NimRTC`，含 `admin:org` scope） |
| GitHub org `dsh-observed` | ⏳ 待网页端创建 | 已登录账号通过 API `POST /orgs` 尝试创建返回 404——官方限制 org 只能在网页端创建（`https://github.com/organizations/new`），API 不支持；且 org 名与仓库 owner 是两个 namespace，仓库已占住 `NimRTC/dsh-observed`，org 可择期再建 |
| npm 包 `dsh-observed@0.0.1` | 🟡 包已就绪，待本人登录发布 | 根目录 `package.json`（name=`dsh-observed`，version=`0.0.1`，files 仅含三份文档）已通过 `npm publish --dry-run` 校验；但当前环境 `npm whoami` 返回 401、既有 `_authToken` 已失效，发布需账号本人完成：`npm login`（或更新 `~/.npmrc` 的 `_authToken`）后执行 `npm publish`。发布前请再次确认 registry 上无同名包（`npm view dsh-observed` 应 404） |
| 域名 `.dev`/`.org`/`.com`/`.io` | ✅ 均未注册（可注册） | DNS 无记录且 `.com` RDAP 返回 404；注册需付费账号在注册商（如 Cloudflare Registrar / Porkbun / Namecheap）完成，建议优先 `.dev`（本项目为开发者工具、HTTPS 强制）与 `.org` |
