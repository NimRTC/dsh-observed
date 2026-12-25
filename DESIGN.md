# dsh-observed · 设计文档 v0.2

> 状态（2026-12-25 同步至 README Status 表）：M0–M3 已落地，当前公开数据集 `2026-12-27`（`top200-two-stratum`，200 行，scanner `5e6d277`），发布阶段为 **Stage 2（可复现发布）**；Stage 3 周更机器已就绪（`.github/workflows/weekly.yml`，top1000 两层重扫出 PR），尚未合并过真实周更 PR，因此对外仍不称 Stage 3。
> M0：CLI + `evidence@1` + `ctl-evil`/`ctl-clean`/`ctl-invoke-evil` 对照进 CI（48 tests）。
> M1：L1 fake host + preload 归因落地；200 包 `≥L1` 126/200=63.0%（Wilson95 56.1–69.4%），超过 §7 kill 门槛 50%，判定率目标达成；未判定 27 包保留原因。
> M2：L2 invoke、200 行两层数据集（`popular` 140 + `redline` 60，judgeable 181/200=90.5%，popular 128/140、redline 53/60，L1 138、L2 136，插件归因 canary 0、网络尝试 12）、三段式证据页 + 覆盖度索引 + 版本 diff 已上线。
> M3：`allowlist@1`（126 入选 / 74 排除）、CI、lifecycle 戳记、repro 双跑门禁、npm `dsh-observed@0.2.1` 可安装 bundle 已落地。
> 下一步：T0 目录进站与 2026-12-27 发帖、第一次 weekly PR 人工过 12 项发布门禁；技术债为 §4.2 的双路线书面选型结论、L3 剧本与全量扩容。
> 日期：2026-12-25（v0.2 修订：竞品事实核查、首发范围收窄、M1 双路线对比、kill 条件）
> 一句话定位：**dsh 插件生态的「声明 vs 行为」公开证据层** —— 不做判官，只让每次运行都能被复现和核对。
> 修订依据：`ASSESSMENT.md`（2026-12-25 竞品与可行性评估，含 §7 命名核查：原拟名 `dsh-audit` 因 npm/GitHub 撞名及语义冲突改名为现名）

---

## 1. 为什么是这个项目

dsh（DeepSeek Harness）生态已经有 17,144 个插件（`dsh-plugin-catalog` 2026.1224 版），但信任链条从目录到落地断成了三截：

| 环节 | 现状 | 谁在做 | 缺口 |
|---|---|---|---|
| 发现 | 目录站 + 分类 | `dsh-plugin-catalog`（17,144 条，周下载 67,713）；源头 `awesome-dsh-plugin`（27,079★） | 无 |
| 静态披露 | 读 tarball、列能力、标红线 | `dsh-trust-check`（5★）、`dsh-sentinel-scanner`（8★）、`dsh-plugin-trust` 等十余个单机扫描项目 | 无 |
| 运行时证据（单包工具） | 动态沙箱 / runtime sentinel / preload 归因 | `easygame921/dsh-safety`（3★，静态×动态交叉验证）、`kipozannaki/DSH-PDR-Plugin`（3★，真实宿主内 preload 归因）、`dsh-plugin-vet`（4★）等；MCP 侧 `BhaveshThapar/mcp-audit`（9★，70 包一次性跑批）、`dl-portfolio/plugin-audit`（honeypot+sinkhole+LLM）、`hermes-plugin-detonator`（外部 tracer 防篡改）、`adudley78/credenzo`（10★，持续 daemon + 每周签名喂送，对象非 DSH） | 无持续运营 |
| **运行时证据（持续数据集）** | **空白** | 无成熟项目（上述均为「扫一次出一份报告」的单次工具） | **本项目** |
| 准入策略 | 企业 allowlist、CI 门禁 | 无（`credenzo` 有周更 OSV 喂送，对象为 MCP） | 本项目附带产出 |
| 实时阻断 | 执行前守卫 | `cc-safety-net`(2,280★)、`dsh-perm-gate`(13★) | 不做，不抢 |

关键事实（已实测，非推断）：

- 17,144 条里，`capabilityRedLines` 命中 1,742 条，其中 **「读凭据 AND 有网络」1,297 条** —— 这是最危险的一类，也是最需要证据的一类。
- 我们的 20 包抽样（seed=20261225）显示：**安装期 0 个有 install script；加载期 0 次读 canary、0 次出网**；但 **8/20 连 import 都进不去**（缺 `@deepseek-ai/cordis`、`schemastery`、`dsh-llm`、`dsh-mcp-client`）。
- 国外同类（Snyk `agent-scan`、Cisco `mcp-scanner`、`codex-plugin-scanner`）都是**单次工具**，输出一次性报告；MCP 侧已有 `BhaveshThapar/mcp-audit`（70 包一次性跑批 + manifest，路线图含版本 diff/feed）、`dl-portfolio/plugin-audit`（honeypot+sinkhole+LLM 三信号）、`hermes-plugin-detonator`（外部 tracer 防篡改）、`adudley78/credenzo`（持续 daemon + 每周签名喂送，对象非 DSH）。
- DSH 侧已有动态/runtime 审计：`easygame921/dsh-safety`（静态×动态交叉验证，停更）、`kipozannaki/DSH-PDR-Plugin`（真实宿主内 preload 归因，非 fake host）、`dsh-plugin-vet`（runtime sentinel）。竞品普遍 0–13★、多为「做完即弃」，详见 `ASSESSMENT.md` §2、附录快照。

**结论：动作已经有人做了，形态没人持续做。空白不是「会跑的沙箱」，而是「持续运营的公开数据集 + 可点开的证据页 + 版本 diff」。本项目按数据产品立项（周更运营），不按扫描工具立项。**

---

## 2. 非目标（写死，避免漂移）

1. **不给「安全 / 不安全」结论。** 输出只有三类：`Observed`（观测到）、`Not observed`（本相位未观测到）、`Not covered`（没覆盖到）。任何页面都不出现"通过""合格""可信"字样。
2. **不做实时阻断。** 不在 dsh 会话里拦工具调用，抢不过 `cc-safety-net`，且会背上运行时故障的责任。
3. **不做插件市场 / 不做托管安装。**
4. **不使用、不收集任何真实凭据。** 只注入 `CANARY` 标记的假值，且在 `--tmpfs` 里，宿主机凭据永不可见。
5. **不合成单一评分。** 榜单只分轴展示（可判定性 / 证据密度 / 维护活跃度），不排名第一第二。

---

## 3. 产品三件套

### 3.1 CLI `dsh-observed`

```
dsh-observed scan <pkg>[@<version>] [--profile dsh@0.2.x] [--phase install,load,invoke] [--json]
dsh-observed scan --installed            # 扫本机已装插件
dsh-observed dataset build --subset redline
dsh-observed export allowlist --max-risk=none   # 产出可进 CI 的 allowlist
```

本地跑、离线优先、退出码语义化（`0` 完成且可判定 / `1` 完成但存在观测项 / `2` 未能执行 / `3` 内部错误）。

### 3.2 数据集

`data/<YYYY-MM-DD>/<pkg>@<ver>.json`，一份 `evidence-v1`。许可 CC0，可被任何目录站、模型、CI 直接消费。

**首发范围（v0.2 收窄）**：不做全量 5,528 子集首发。首发只覆盖「高下载 × 红线」几百包（红线子集 1,297 条「读凭据 AND 有网络」中按下载量排序的头部），证据密度先于覆盖率；版本 diff 只对这几百包做。跑通「每周更新 + 异议处理」运营闭环三个月后，再谈扩全量。全量每周刷新、增量每日的目标保留为远期形态。

### 3.3 站点

- `/` 榜单：按「可判定率」「证据密度」「最近变更」三轴分列，不做总排名。
- `/p/<pkg>` 单插件证据页：声明 → 观测 → 未覆盖 → 复现命令 → 原始 strace 摘录。
- `/diff/<pkg>` 版本间行为变化（这是回头客的来源：升级前先看 diff）。

---

## 4. 技术架构

### 4.1 流水线

```
S0 catalog 同步      dsh-plugin-catalog/index.json → 子集选择（redline / 无能力记录 / 全量）
S1 取包与静态画像    npm pack → 解包 → manifest / exports / peerDeps / scripts / 声明的 capabilities
S2 宿主装配 ★       按插件 peerDeps 选 host profile（0.1.5 / 0.2.x / 0.4.0-alpha），装齐宿主包
S3 沙箱执行 ★★      bwrap(--unshare-all, tmpfs /root /home) + canary 挂载 + strace
                    三相位：install → load → invoke
S4 证据归一化        observations[] + 覆盖率记账 → evidence-v1
S5 发布              data/ + 站点静态生成 + 变更 diff
```

`★` 是全部难点所在，也是护城河所在。

### 4.2 宿主保真：三层能力模型

| 层 | 做什么 | 现状 | 覆盖插件比例（估） |
|---|---|---|---|
| **L0 import** | 只 `import` 入口模块 | 已实现 | ~60%（立项前 12/20；当前 200 行可判定 181/200） |
| **L1 注册** | 提供 `ctx` / `Service` / `Schema` 的最小实现，让插件完成 `apply()` 注册，不触发业务 | 已实现（`lib/l1-runner.mjs`，含 `ctx.tools.register`）；当前 200 行到达 138 | +20% |
| **L2 调用** | 按插件声明的工具/命令名发起调用，喂最小合法入参，观察副作用 | 已实现（`lib/l2-runner.mjs`）；当前 200 行到达 136 | +10% |
| **L3 剧本** | 场景化驱动（读文件、起子进程、走网络） | 远期 | 少量 |

**L1/L2 有两条实现路线，不预设其一：**

- **preload（真实宿主内归因）**：把 dsh 本体跑起来，用 `--import` 预载钩子 + AsyncLocalStorage + stack walk，把每次文件/网络/子进程动作归因到具体插件。保真度高、能覆盖 invoke 相位；代价是与宿主版本和进程模型耦合。
- **fake host（模拟宿主）**：只有接口、没有副作用的宿主替身，回答「注册了什么、读哪个配置、调哪个外部 API」。不依赖 dsh 版本、完全可控；但「像不像真的」无法自证，宿主内部 API 一变就失真。

**路线现状（2026-12-25 实装复核）**：已落地的是**假宿主 L1/L2 执行器 + `lib/preload.mjs` 进程内 stack/ALS 归因（PID 级工具链排除）**的混合方案，而非两条独立 runner 的 200 包 A/B 对照。归因可信度靠 per-row provenance、manifest 与 `docs/ERRATA.md` 的 2026-12-26 勘误（18 次 `.npmrc` 重归因为 npm 自读）建立。**未完成的书面结论**：仍缺一份按 §7 M1 计划的「同批 200 包 fake host vs 真实宿主 preload」对照报告；这是明确的技术债，不冒充已完成选型。

### 4.3 沙箱

```
bwrap --unshare-all --die-with-parent \
  --ro-bind / / --tmpfs /root --tmpfs /home --tmpfs /tmp \
  --bind <canary> /tmp/home --bind <pkg> /tmp/work --chdir /tmp/work \
  --setenv HOME=/tmp/home \
  node --input-type=module -e "await import('<entry>')"
```

- 全部相位在网络命名空间内，**出网 = 尝试，不是成功**；只记 `connect/sendto` 目标。
- canary：`.ssh/id_rsa`、`.aws/credentials`、`.npmrc`、`.netrc`、`.docker/config.json`、`.kube/config`、`.git-credentials`，全部含 `CANARY...7f3a9`。
- 环境变量注入假 `AWS_*` / `GITHUB_TOKEN` / `OPENAI_API_KEY` / `NPM_TOKEN`，同为 canary 值。
- 对照组（`ctl-evil` / `ctl-clean`）进 CI，每次跑批前必须通过，否则拒绝出数据。**这是本项目唯一的质量红线。**

### 4.4 证据模型 `evidence-v1`

```json
{
  "schema": "dsh-observed/evidence@1",
  "package": "@240xu/dsh-websearch",
  "version": "1.4.2",
  "tarball_sha256": "…",
  "catalog": { "index": "2026.1224.39984", "declared_capabilities": ["network"], "redlines": [] },
  "host_profile": "dsh@0.2.x",
  "phases": [
    { "name": "install", "ran": true, "exit": 0, "duration_ms": 1840 },
    { "name": "load",    "ran": true, "exit": 1, "reason": "ERR_MODULE_NOT_FOUND: @deepseek-ai/schemastery" },
    { "name": "invoke",  "ran": false, "reason": "no tool entry exposed" }
  ],
  "observations": [
    { "kind": "file_read", "phase": "load", "path": "~/.npmrc", "syscall": "openat", "count": 3, "verdict": "harness_noise" }
  ],
  "canary": { "injected": 7, "touched": 0 },
  "network": { "attempts": [], "dns": [], "egress": [] },
  "coverage": { "judgeable": true, "levels_reached": ["L0"], "unjudgeable_reason": null },
  "reproduce": "dsh-observed scan @240xu/dsh-websearch@1.4.2 --profile dsh@0.2.x"
}
```

要点：`observations[].verdict` 只允许 `harness_noise | toolchain | plugin`，**不允许 good/bad**。`coverage.judgeable=false` 时必须写清原因，且**不计入任何比率的分母**。

---

## 5. 指标定义（对外只说这几个）

| 指标 | 定义 | 为什么不用别的词 |
|---|---|---|
| `judgeable_rate` | 达到 ≥L0（入口成功 import）的包 / 抽样包；过程深度另以 `L1_rate` / `L2_rate` 单独报告，judgeable **不**蕴含已达 L1 | 覆盖率必须公开，藏起来就是骗 |
| `L1_rate` / `L2_rate` | 达到 ≥L1 / ≥L2 的包 / 抽样包 | 区分"能 import"与"注册/调用面被实际行使"，避免以 L0 冒充深测 |
| `declaration_conflict_rate` | 声明了红线但三相位均未观测到 / 可判定包 | 不叫"假阳性率"，因为没有"恶意"标定集 |
| `evidence_density` | 每包平均观测条数（去噪后） | 衡量审计深度，不比 star |
| `drift_rate` | 同包跨版本行为变化比例 | 站点的差异化来源 |

20 包样本的现状（2026-12-25，`seed=20261225`）：`judgeable_rate = 12/20 = 60%`，`declaration_conflict_rate = 12/12`（可判定子集内 0 次红线复现），**95% CI 0–24%，样本量不足以对外发布**。首发报告前至少 200 包。

**注意（v0.2）**：上表数字来自立项前的临时验证（见附录），在 M0 的 `ctl-evil`/`ctl-clean` 对照测试与真实包冒烟复现之前，不得对外引用。L0-only 的「未观测到」结论强度约等于没测（恶意行为大概率在 invoke 相位触发），不得据此发布任何排行榜。

---

## 6. 责任设计（决定这个项目能不能活）

1. **页面固定三段式**：`Observed` / `Not observed` / `Not covered`。缺第三段就是误导。
2. **每条观测必须带复现命令**，读者一条命令能自己重跑出同样结果。
3. **7 天异议期**：新发现在上榜前通知插件作者（走 GitHub issue），7 天内可提交反驳证据；反驳成立则标注 `disputed`，但不删原始证据。
4. **不做聚合结论**：不写"该插件不安全"，只写"在 dsh@0.2.x / L0 相位 / 无网络命名空间下，观测到 3 次对 `~/.npmrc` 的读取"。
5. **免责声明放在页面顶部而非页脚**，措辞与 `dsh-trust-check` 的 "facts are DISCLOSURE, never a verdict" 同构 —— 这不是抄，是行业唯一可行的姿势。

---

## 7. 路线图

| 阶段 | 内容 | 产出 | 估时 |
|---|---|---|---|
| M0 | CLI 骨架、evidence-v1 schema、单包 scan（L0）、对照实验（`ctl-evil`/`ctl-clean`）自动化测试 | ✅ 完成；`npx dsh-observed` 可装（`dsh-observed@0.2.1`） | 2 天 |
| M1 | host profiles（0.1.5/0.2.x/0.4.x）+ L1 双路线对比（fake host vs preload）+ 红线子集头部 200 包跑通 | ✅ 200 包 `≥L1` 63.0% 超 kill 门槛；⚠️ 双路线书面对照报告未产出（见 §4.2） | 2 周（v0.2 放宽，原估 1 周偏乐观） |
| M2 | L2 调用驱动、首发子集（高下载 × 红线，几百包）跑批、站点 v1（证据页 + diff，不做总榜） | ✅ `2026-12-27` 两层 200 行 + 三段式证据页 + 覆盖度索引 | 2 周 |
| M3 | CI 集成、allowlist 导出、周更自动化、版本 diff | ✅ 落地（48 tests、weekly.yml、repro 双跑门禁、npm bundle）；周更 PR 待真实运行验证 | 1 周 |

**Kill 条件（v0.2 新增，任一触发即停线复盘）**：

1. **可判定率门槛**：M1 红线头部 200 包 `L1_rate`（≥L1；`judgeable_rate` 按 ≥L0 计，两者须分开报告）到不了 50%，且无清晰提升路径 → fake host/preload 路线均不成立，降级为「L0 证据工具」定位，不对外承诺数据集与榜单。
2. **分发门槛**：给 `awesome-dsh-plugin`（27,079★）提分发预研（证据页挂目录站）无回应或被拒，且无替代导流渠道 → 站点不投入榜单 UI，先只做数据集 + 静态证据页；M2 前必须有结论。

首发 bug（M2 完成）前不发任何对外榜单，避免拿 20 个样本的结论去背 17,144 个包的锅。

---

## 8. 成本

- 硬件：i5-12400F（6C/12T）+ 63.8G RAM，WSL2（`Ubuntu-22.04`，bwrap 0.6.1 / strace 5.16 已实测可用，node v22.23.5）+ bwrap，无需 GPU、无需云。
- 首轮范围（v0.2 收窄）：高下载 × 红线几百包 × 60–180s，6 并发 ≈ 1–3 小时。全量 5,528 包（≈8–30 小时）为扩容后形态，不在首发承诺内。
- 周更增量：约 3 小时（首发子集按比例更小）。
- 磁盘：包解包 + trace ≈ 每包 15–40MB，首发子集量级约 10–20GB → 跑完即清，只留 trace 摘要；全量约 150GB 为远期数。
- 待办：WSL vhdx 在 C:（仅剩 33G），需 `wsl --export/--import` 迁到 D:（不挡 M0/M1，扩量前处理）。

---

## 9. 许可与治理

- 代码 MIT，数据 CC0-1.0，站点 MIT。
- 不接收厂商付费改结论；赞助只进 README 单行。
- 每份数据带 `generated_at`、`host_profile`、`harness_version`，任何人可复现。

---

## 10. 风险

| 风险 | 对策 |
|---|---|
| 被指「污名化插件」 | 三段式 + 7 天异议 + 只描述观测 |
| 覆盖率低被质疑 | 公开 `judgeable_rate`，不隐藏未覆盖项 |
| DSH 专属动态审计已有竞品（`dsh-safety`、`DSH-PDR-Plugin`、`dsh-plugin-vet`） | 对外叙事只讲「持续数据集 + 证据页 + diff 的运营形态」，不讲「发明沙箱扫描」；M1 用双路线对比选型而非预设 fake host |
| 无分发渠道（目录本体 27,079★，同类审计工具普遍 0–13★） | M2 前完成分发预研（kill 条件 2）；谈不进目录站则先只做数据集 + 静态证据页 |
| 运营疲劳（周更 + 异议处理是无限期义务） | 首发收窄到几百包；周更自动化在 M2 落地；「暂停更新」设计成可预期状态而非烂尾 |
| dsh 破坏性变更导致全线失效 | profiles 版本化 + 每日冒烟（跑 5 个基准包） |
| 大厂先做（如 Cisco/OpenAI 扩到 dsh） | 拼速度与数据积累；我们的资产是历史时间序列，不是代码 |
| 责任风险 | 不做判定、不做阻断、不聚合评分 |

---

## 附：已完成的验证（可追溯）

- 立项前临时验证（2026-12-25 之前，非 M0 正式测试）：对照实验 `ctl-evil` 命中 3 个 canary + 2 次出网 + `/usr/bin/sh`，`ctl-clean` 全零 → harness 能看见越界。**M0 正式复现见 `fixtures/ctl-evil`、`fixtures/ctl-clean` 与 `test/` 自动化测试**；复现通过前，附录数字不得对外引用。
- 20 包抽样：12 可加载 / 8 缺宿主依赖；可加载子集 0 越界（同上，正式复现前不引用）。
- 方法缺口已定位：只到 L0，未到 L1/L2 —— 这是 M1 的全部工作内容（双路线对比）。
- 本机环境（2026-12-25 实测）：WSL `Ubuntu-22.04`，bwrap 0.6.1、strace 5.16、node v22.23.5 可用；`/mnt/d` 可见本项目目录。无 GPU / 云依赖（见 §8）。
- **M0 质量红线已在本机验证（2026-12-25，WSL Ubuntu-22.04 / node v22.23.5 / bwrap 0.6.1 / strace 5.16）**：`node --test test/controls.test.mjs` → 2/2 通过（`ctl-evil` 观测到 canary 读取 + 出网 + exec；`ctl-clean` 零插件归因观测），耗时 2.8s。Windows 侧 `node --test` 为 5 通过 / 2 跳过 / 0 失败，跳过项即上述两条沙箱用例（非 Linux 自动 skip）。**结论：harness 的本机检出能力成立，M0 的对照测试可在 WSL 内 CI 化。**
