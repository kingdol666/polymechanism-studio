# 验收：SciBrain（科学大脑）学习闭环 + ustc 实机三会话（学习 → 运用 → 睡眠巩固）

日期：2026-12-28
基线：dev 构建 `dsh-plugin-desktop/lib/main.js`（2.7.1 版本号 + 未提交改动），CDP 9337，模型 **ustc/qwen-flash**（应用内路由，深度思考开），
真实 `~/.pmstudio`（非隔离 profile），工作区 `D:/pm-acceptance/ga-6curve-2026-12-03`（domain `pla-phsq`）。
依据：
- 任务书：`.omc/real-demo/brief-scibrain-{A,B,C}.md`
- 会话记录与截图：`.omc/real-demo/session-scibrain-{A,B,C5}.txt`；截图副本 `docs/polymechanism/acceptance/data/scibrain-2026-12-28/`
  （`scibrain-{units,trace,structure,review}.png` 四个 tab，`session-scibrain-{B,C5}-end.png` 两个会话的最终汇报）
- 驱动与分析脚本：`drive-scibrain.mjs`（建会话、发任务、轮询、自动放行）、`analyze-scibrain.mjs`（解码 session.v4 日志：注入次数、mind_* 调用、失败调用）、`audit-scibrain-ui.mjs`
- 大脑数据：`~/.pmstudio/research-mind/{vault,episodes,usage.jsonl,history.jsonl}`
- 设计与规则：`docs/polymechanism/13-研究心智知识网络设计.md` §12

---

## 1. 三个会话的设计与结果

| 会话 | 目的 | 任务 | 结果（实测） |
| --- | --- | --- | --- |
| **A · 学习** | 让大脑在真实科研任务里**自己记住、自己复盘、自己沉淀** | PLA 二次升温 DSC：分析 `dsc_PLA_AM_h2.csv` → 立竞争假设 → 判别 → 门控 → 报告 | 9 分钟 / 39 次工具调用 / 2.9M tok；会话 `session-9cbdc223…`，项目 `PR-36-5256`。信号 5 条：`tool-error`(漏 `projectId`) → `tool-correction` → **自动入库 EX-7-3c8f**；2 条 `hypothesis-settled`（refuted）；1 条 `gate-verdict`（G-COMPETE block）。Agent 自行 `mind_reflect`×2 → `mind_learn(units, signalIds)` 沉淀 **EX-8-08c7 / CN-2-2195 / EX-9-5cba**（candidate，溯源到 SG-4/5/6） |
| **B · 运用** | 新会话、**另一个专家**做同类任务：验证经验被想起来、被用上、被反馈 | DSC 分析**委派给表征专家子智能体** + 判别实验设计 | 6 分钟 / 35 步 / 2.6M tok；根会话 `session-ce79cd41…`（polymer-scientist，40 calls）+ 子会话 `9dc59c69…`（polymer-characterization，17 calls），项目 `PR-37-b613`。子智能体 `mind_recall` 后 **`mind_apply(helped)` 于 EX-9-5cba、CN-2-2195（A 会话沉淀）** 与 EX-4-b416、EX-5-3882（先验种子）；分析一次通过。根会话再沉淀 **EX-12-30c8 / EX-13-1d8e** |
| **C5 · 睡眠巩固** | Agent **不调用任何 mind_ 工具**时，大脑是否还能自己学到东西 | 登记假设后零证据直接迁到 supported（被门控拦截），随即结束 | 16 秒 / 248K tok；会话 `session-475746a6…`，项目 `PR-42-84e6`。1 条 `gate-blocked`；Agent 转 idle 4 s 后后台一次受限调用：日志 `scibrain: consolidated 3 unit(s) … via qwen-flash`，自动沉淀 **EX-14-ea6b / EX-15-ecb1 / EX-16-ae00**（author `scibrain:reflect`，溯源 SG-2-45c1） |

最终 vault：25 个节点 = 先验种子 12（active）+ 实机学到 13（2 个来源 SR、1 个概念、4 条 Agent 沉淀经验、3 条大脑自动入库、3 条睡眠巩固）；
7 个 episode / 24 条信号 / 未复盘 0；`mind_apply` 4 次（覆盖 8 个节点，全部 helped，harmful 0）。

---

## 2. 六个回路的实测证据

| 回路 | 实测证据 | 判断 |
| --- | --- | --- |
| ① 经历捕获 | A/B/C5 共 24 条信号：task 7、tool-error 6、tool-correction 3、gate-blocked 5、hypothesis-settled 2、gate-verdict 1。子智能体的调用（B 的 17 次）按 `parentSession` 归并到根会话的同一个 episode | **通过** |
| ② 自动学习 | 会话里失败→成功的调用被大脑自己写成 candidate 经验：EX-7-3c8f（`pm_dsc_analyze` 漏 `projectId`）、EX-10-2310（`pm_experiment_plan` 的 `factors[0]` 须为对象）、EX-11-19ee（`mind_learn` 的 `source` 须为对象）；author `scibrain:auto` | **通过**（措辞失真缺陷见 §4-1，已修复） |
| ③ 复盘巩固 | 主路径：A、B 的 Agent 看到「N 条未复盘」提醒后调用 `mind_reflect`，用 `mind_learn(units, signalIds)` 沉淀并把信号标记 reflected。兜底路径：C5 全程不调用 mind_ 工具，睡眠巩固仍沉淀 3 条 | **通过**（截断缺陷见 §4-4，已修复；C1–C4 四次失败复跑是修复前的诊断运行） |
| ④ 自动联想 | 回合开始联想：A 根会话 1 次（EX-5-3882 / PD-4-161b / EX-4-b416）；B 根会话 1 次、**子智能体 3 次**（PD-4 / EX-4 / EX-3 / PD-3）。常驻状态块：A digest×7 reminder×5；B 根 ×7/×5、子 ×6/×5；系统提示含 SciBrain 块 | **通过** |
| ⑤ 强化/修正 | `mind_apply(helped)`：A ×2，B ×2（根、子各一，子智能体的一条同时覆盖 A 会话的 EX-9、CN-2 与种子 EX-4、EX-5） | **通过**；`harmful` 路径本机未出现（单测覆盖） |
| ⑥ 凝练 | 本轮未触发（候选节点尚未经 reviewer 审阅）；上一轮验收已覆盖「凝练并发布」 | **未实测**（见 §6） |

**跨会话、跨专家的知识迁移是本轮最硬的一条证据**：A 会话由 polymer-scientist 沉淀的 EX-9-5cba（β 与样品质量无记载时的处理）和 CN-2-2195（ΔHcc/ΔHm 标尺），
在 B 会话里被**另一个专家**（表征子智能体）通过 `mind_recall` 取回并用于分析，最后由它自己 `mind_apply` 确认「确有帮助」——
最终汇报原文：「SciBrain 复用：有——直接沿用……分析一次通过、零 INVALID_ARGUMENT」。

---

## 3. 实机学到并留在 vault 里的知识（全部 candidate，待审阅）

| id | 来源 | 内容 |
| --- | --- | --- |
| EX-8-08c7 | A · Agent 复盘 | G-COMPETE 要的是「可排除的竞争解释」：先立方法学伪影假设并证伪，不要虚报排除真竞争者 |
| EX-9-5cba | A · Agent 复盘 | β 与样品质量无记载时：当显式假设 + 给 1/β 敏感带 + 用文献锚点反证 |
| CN-2-2195 | A · Agent 复盘 | ΔHcc/ΔHm 是 DSC 二次升温的焓分配标尺（对升温速率不敏感） |
| EX-12-30c8 | B · Agent 复盘 | 子代理结果只能靠完成通知取回（`job_output` 不认 delegate id） |
| EX-13-1d8e | B · Agent 复盘 | 派单前按子代理白名单写要求（characterization 无 `pm_data_qc` / `send_message`） |
| EX-7-3c8f / EX-10-2310 / EX-11-19ee | 自动学习 | `pm_dsc_analyze` 必填 `projectId`；`pm_experiment_plan` 的 `factors[0]` 须为对象；`mind_learn` 的 `source` 须为对象 |
| EX-14-ea6b / EX-15-ecb1 / EX-16-ae00 | C5 · 睡眠巩固 | 结论迁移前先绑定足量证据；显式声明并排除竞争解释；零证据直接迁移属无效重试 |

---

## 4. 实机中发现并修复的缺陷

| # | 现象（怎么发现的） | 根因 | 修复 | 回归 |
| --- | --- | --- | --- | --- |
| 1 | B 会话自动入库 EX-10 写成「保持参数重新调用后成功」，实际模型把 `factors[0]` 从字符串改成了对象 | 落盘的参数视图把数组折叠成 `<array:1>`，两次调用看起来一样；差异只看裁剪视图 | 改动路径改由**原始参数深比较**得出（`argumentChanges`，`changedKeys`/`fixedValues` 如 `factors[0]=<object>`），完全相同才写「原样重试」 | `signals.spec`、`capture.spec` 新增 3 个用例 |
| 2 | 参数校验失败被归为泛化的 `TOOL_ERROR`，标题学不到「错在哪」 | 抛错消息只识别 `missing required property` | 增加 `invalid arguments: "path" <约束>` → `INVALID_<PATH>` 分类；标题写「参数 factors[0] 不合法（must be an object）」 | 同上 |
| 3 | 子智能体调用白名单外工具（`pm_data_qc`、`send_message`）被记成普通工具错误 | DSH `tools.guard` 的拒绝是抛错字符串，无错误码 | 识别 `不在子智能体「X」的允许清单中` → `TOOL_NOT_ALLOWED` → `permission-denied`，自动入库为「子智能体「表征分析专家」无权调用」的委派规则 | `capture.spec` 新增用例 |
| 4 | C 会话（不调用 mind_ 工具）结束后 4 分钟未复盘仍为 1，且**无任何日志** | 诊断后发现机制在跑，但 `maxTokens=900` 把 qwen-flash 的 JSON 截断（答案 1415 字符不可解析）→ 0 条；而 Cordis logger 未装 exporter 时只进内存，失败完全无声 | 上限 3000 + 提示词要求字段精简；解析失败时 salvage `units` 数组里已闭合的对象；`finish=max-tokens` 标 `truncated`；主进程日志改走 console 并写明每种结果/原因 | C5 实机复验通过；`consolidate.spec` 新增用例 |
| 5 | 同一会话在 60 s 的后台调用期间又 idle 会重复巩固 | 只判断「是否有 Agent 在跑」，没有在途标记 | 在途集合 + 重跑标记；复审指出「认领」发生在第一次 `await` 之后仍有竞态窗口，已改为在首个 `await` 前认领 | `runtime.spec` 新增「同时只跑一个、期间到达的信号不丢」用例 |
| 6 | 评审发现：工具参数 `preset` / `actor` 由模型填写，无归属的会话可以自称 reviewer 调 `mind_review`，或把改动署名成 `human` | 早期设计的「preset 提示兜底」 | 移除两个参数；身份只来自运行时归属（注册表 → session header），审计 actor 固定 `preset:<id>` | `tools.spec` 改为断言「伪造不提权、不换署名」 |
| 7 | 回归时偶发：自动入库后未标记 reflected（Windows） | 临时文件 rename 被扫描器瞬时占用（EPERM/EBUSY），捕获循环吞掉异常 | `replaceFile` 对瞬时错误重试至多 5 次（vault 与 episode 共用） | `atomic.spec`；套件连跑 8 次全绿 |
| 8 | 复审发现：顶层 Agent 释放后提醒状态仍留在内存 | `states` 只增不减 | `agent/disposed` 时清理（子代理释放不影响根会话） | `runtime.spec` 新增用例 |

实机留下的两条失真经验（EX-10、EX-11）已按 episode 里记录的事实改写，审计 actor 为 `operator:acceptance-cleanup`。

---

## 5. 回归与质量门（全部实跑）

- `dsh-research-mind`：13 个 spec **91/91**（连跑 8 次全绿）；`tsc --noEmit` 0 错。
- `pm-research`：**75/75**。
- desktop 聚焦 9 个 spec（client-mind / agent-team-seed / shipped-plugin-bundles / preset-composition / package / profile / client-pm-studio / client-pm-workbench / client-literature）**192/192**。
- desktop 全量 build `EXIT=0`；`verify:profile` `EXIT=0`（隔离 profile 真实启动，日志可见 `scibrain: seeded 12 prior-knowledge unit(s)`）；`verify:agent-team` `EXIT=0`；`check:desktop-variants` `EXIT=0`。
- 评审：Standards / Spec 双轴首轮 + 修复后的增量复审（两轴均 PASS；可执行项已全部处理，判断类条目与理由见 `.omc/real-demo/g006-ai-slop-report.md`）。

---

## 6. 产品现状、遗留与说明

**用户机器上保留的状态（预期）**：`~/.pmstudio/research-mind` 含 12 条先验种子（active）与 13 条实机学到的节点（candidate，等 reviewer/人工审阅）；
`~/.pmstudio/agent-skill/agents.json` 的五专家白名单已含 `mind_reflect`（升级前备份 `.omc/real-demo/agents.json.bak-pre-scibrain`）；`.seeded-v1` 标记已写入。

**遗留边界**
- 凝练（⑥）与 `harmful` 反馈路径本轮未在实机触发。
- 审阅仍是人工/reviewer 的事：大脑自动产出一律 candidate，不会自己把经验升为 active。
- 旧会话遗留的未复盘信号只在该会话再次运行时被睡眠巩固；跨会话清理由 `mind_reflect(all:true)` 或面板完成（C1–C4 的 4 条已按事实挂到 EX-14）。
- 本轮实机在工作区留有 7 个 `SCIBRAIN-*` 测试项目（PR-36…PR-42）与对应证据，未清理。
- 仅改 Stable（`dsh-plugin-desktop`）；按 AGENT.md §7 fork 过渡期规则 **beta mirror pending**。

---

## 7. 2.8.0 最终构建复验（会话 D / E，2026-12-28）

在 2.8.0 最终构建（dev Electron，CDP 9337，ustc/qwen-flash）上再跑一轮「实际作业 + 睡眠巩固」：

- **会话 D**（`session-26bb2a2e…`，项目 `PR-43-4adf`，4 分钟 / 25 次工具调用 / 1.8M tok）：`pm_dsc_analyze` 给出 Tg=60.92 °C（台阶中点）、Tcc=96.93 °C、Tm=176.93 °C、ΔHm=53.15 J/g、ΔHcc=23.66 J/g、Xc=31.50%（EV-1-1da7，QC PASS）；假设 HY-1-115f 按合法链 proposed→conditional 一步推进；
  `pm_mechanism_query(anchors=["crystallinity"])` 返回刚建的候选边 ED-1-6313（**第二轮 B 缺陷修复实机验证**）；`pm_hypothesis_query` 核对终态 conditional 1/1（**C 新工具实机验证**）；
  联想注入 1 次（EX-4-b416 / EX-5-3882 / PD-4-161b），Agent `mind_apply(helped)` 于 EX-4、EX-5、EX-2-48b3，沉淀 EX-19-68ed；
  期间真实失败→成功 3 对，自动学习 **EX-17-63af / EX-18-a583 / EX-20-8678**。EX-18 同轮出现的标题曾把额外改动的 `conditions.note` 一并列为必填——已在 `proceduralDraft` 修正（标题只点名 message 里的必填参数，额外改动写入 summary）并加回归测试。
- **会话 E**（`session-648fc471…`，项目 `PR-44-fb90`，55 s，**不调用任何 mind_ 工具**）：1 条 `gate-blocked`；idle 后主进程日志 `[dsh-research-mind] scibrain: consolidated 3 unit(s) from 3 signal(s) via qwen-flash`，自动沉淀 **EX-21-8873 / EX-22-250b / EX-23-e6a1**（author `scibrain:reflect`）。
- 最终 vault：33 个节点 = 先验种子 12（active）+ Agent 沉淀 6（EX-8/9/12/13/19 与 CN-2，candidate）+ 来源 3（SR-1/2/3，active）+ 自动学习 6（EX-7/10/11/17/18/20）+ 睡眠巩固 6（EX-14/15/16/21/22/23）；
  9 个 episode / 33 行 = 24 条学习信号 + 9 条任务头，未复盘 0；`mind_apply` 16 次（全部 helped）。
- UI 审计（`audit-scibrain-ui.mjs`）：SciBrain 页 5 个 tab 正常，学习信号卡 24（待复盘 0 · 自动入库 6 · 应用 16 · 有帮助 16 / 有害 0）。

**2.8.0 一并修复的第二轮验收问题**（`docs/polymechanism/acceptance/2026-12-17-round2-acceptance.md` §4）：B `pm_mechanism_query` 端点解析（pm-core，+1 测试）、C `pm_hypothesis_query` 新工具（pm-research，工具面 50→51，+1 测试）、D DSC 降温段→`melt_crystallization` / `scanDirection` / `deltaHcJg`（+1 selftest）、E 报告 `verdict`→末行 `VERDICT: …` + lint 提醒（+1 selftest）、F `pm_knowledge_query` 增加 `projectId` / `domain` 过滤（+1 测试）、G `domain_route` 同分按 priority 排序 + alternatives 前 5 + 确认问题列出全部相近候选（+1 测试）、H 知识卡不再继承论文 DOI（kb-rag 1.6.8-pm4）。
未处理（如实）：A 上下文压缩首轮超时（上游 harness 行为，未改子模块）；I kb_search 卡片 score 显示（vendor 前端渲染）。
