# dsh-observed · 设计文档 v0.1

> 状态：设计草案（可执行起点）
> 日期：2026-12-25
> 一句话定位：**dsh 插件生态的「声明 vs 行为」公开证据层** —— 不做判官，只让每次运行都能被复现和核对。

---

## 1. 为什么是这个项目

dsh（DeepSeek Harness）生态已经有 17,144 个插件（`dsh-plugin-catalog` 2026.1224 版），但信任链条从目录到落地断成了三截：

| 环节 | 现状 | 谁在做 | 缺口 |
|---|---|---|---|
| 发现 | 目录站 + 分类 | `dsh-plugin-catalog`（331k 下载） | 无 |
| 静态披露 | 读 tarball、列能力、标红线 | `dsh-trust-check`（31,645 下载 / 5 star） | 无 |
| **运行时证据** | **几乎空白** | 无成熟项目 | **本项目** |
| 准入策略 | 企业 allowlist、CI 门禁 | 无 | 本项目附带产出 |
| 实时阻断 | 执行前守卫 | `cc-safety-net`(2,280★)、`dsh-perm-gate` | 不做，不抢 |

关键事实（已实测，非推断）：

- 17,144 条里，`capabilityRedLines` 命中 1,742 条，其中 **「读凭据 AND 有网络」1,297 条** —— 这是最危险的一类，也是最需要证据的一类。
- 我们的 20 包抽样（seed=20261225）显示：**安装期 0 个有 install script；加载期 0 次读 canary、0 次出网**；但 **8/20 连 import 都进不去**（缺 `@deepseek-ai/cordis`、`schemastery`、`dsh-llm`、`dsh-mcp-client`）。
- 国外同类（Snyk `mcp-scan`、Cisco CIS Prober、`codex-plugin-doctor`、Sovereign MCP Auditor）都是**单次工具**，输出一次性报告；学术界 SandScope 在 100 个仓库里也只跑完了 35 个动态扫描。

**结论：动作已经有人做了，形态没人做。空白是「持续全量的公开数据集 + 可点开的证据页」。**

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

`data/<YYYY-MM-DD>/<pkg>@<ver>.json`，一份 `evidence-v1`。全量每周刷新，增量每日。许可 CC0，可被任何目录站、模型、CI 直接消费。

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
| **L0 import** | 只 `import` 入口模块 | 已实现 | ~60%（实测 12/20） |
| **L1 注册** | 提供 `ctx` / `Service` / `Schema` 的最小实现，让插件完成 `apply()` 注册，不触发业务 | 待做 | +20% |
| **L2 调用** | 按插件声明的工具/命令名发起调用，喂最小合法入参，观察副作用 | 待做 | +10% |
| **L3 剧本** | 场景化驱动（读文件、起子进程、走网络） | 远期 | 少量 |

**L1/L2 就是「fake host」**：一个只有接口、没有实现副作用的 dsh 宿主替身。它必须回答：这个插件注册了什么、它会读哪个配置、它调用了哪个外部 API。没有它，"读凭据 + 出网"这类声明永远只能停在静态猜测。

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
| `judgeable_rate` | 达到 ≥L1 的包 / 抽样包 | 覆盖率必须公开，藏起来就是骗 |
| `declaration_conflict_rate` | 声明了红线但三相位均未观测到 / 可判定包 | 不叫"假阳性率"，因为没有"恶意"标定集 |
| `evidence_density` | 每包平均观测条数（去噪后） | 衡量审计深度，不比 star |
| `drift_rate` | 同包跨版本行为变化比例 | 站点的差异化来源 |

20 包样本的现状（2026-12-25，`seed=20261225`）：`judgeable_rate = 12/20 = 60%`，`declaration_conflict_rate = 12/12`（可判定子集内 0 次红线复现），**95% CI 0–24%，样本量不足以对外发布**。首发报告前至少 200 包。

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
| **M0** | CLI 骨架、evidence-v1 schema、单包 scan（L0）、对照实验进 CI | 可 `npx dsh-observed scan <pkg>` | 2 天 |
| **M1** | host profiles（0.1.5/0.2.x/0.4.x）+ L1 fake host + 200 包跑通 | `judgeable_rate` 提到 80%+ | 1 周 |
| **M2** | L2 调用驱动、全量 5,528 子集跑批、站点 v1（榜单 + 证据页） | 首发数据集 + 站点 | 2 周 |
| **M3** | CI 集成、allowlist 导出、周更自动化、版本 diff | 企业可用 | 1 周 |

首发（M2 完成）前不发任何对外榜单，避免拿 20 个样本的结论去背 17,144 个包的锅。

---

## 8. 成本

- 硬件：i5-12400F（6C/12T）+ 63.8G RAM，WSL2 + bwrap，无需 GPU、无需云。
- 首轮全量：5,528 包 × 60–180s，6 并发 ≈ 30 小时；分级（T1 只启动 / T2 全相位）可压到 8–10 小时。
- 周更增量：约 3 小时。
- 磁盘：包解包 + trace ≈ 每包 15–40MB，全量约 150GB → 跑完即清，只留 trace 摘要（D: 剩 188G，够）。
- 待办：WSL vhdx 在 C:（仅剩 33G），需 `wsl --export/--import` 迁到 D:。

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
| dsh 破坏性变更导致全线失效 | profiles 版本化 + 每日冒烟（跑 5 个基准包） |
| 大厂先做（如 Cisco/OpenAI 扩到 dsh） | 拼速度与数据积累；我们的资产是历史时间序列，不是代码 |
| 责任风险 | 不做判定、不做阻断、不聚合评分 |

---

## 附：已完成的验证（可追溯）

- 对照实验：`ctl-evil` 命中 3 个 canary + 2 次出网 + `/usr/bin/sh`；`ctl-clean` 全零 → harness 能看见越界。
- 20 包抽样：12 可加载 / 8 缺宿主依赖；可加载子集 0 越界。
- 方法缺口已定位：只到 L0，未到 L1/L2 —— 这是 M1 的全部工作内容。
