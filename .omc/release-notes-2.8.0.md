# PolyMechanism Studio 2.8.0

**SciBrain（科学大脑）学习闭环** + 12 月能力审计修复 + 第二轮验收问题收口。

安装包：`PolyMechanism-Studio-2.8.0-x64-Setup.exe`（384,771,407 bytes）
SHA-256：`f18ac06778774a23946890b8dfed3c5aa6594ad2264225c799f57962d73c8702`

## 新增：SciBrain（研究心智知识网络插件 `dsh-research-mind`）

- **知识网**：Markdown vault（`~/.pmstudio/research-mind`→`research-mind`）五类节点（来源/范式/经验/知识/技能），candidate→active 状态机（仅 reviewer 或人类可审阅），人类可在面板直接编辑（乐观并发 expectedRev），每次改动写审计与用量日志。
- **10 个 `mind_*` 工具**：`mind_source`、`mind_learn`、`mind_recall`、`mind_reflect`、`mind_get`、`mind_apply`、`mind_update`、`mind_review`、`mind_synthesize`、`mind_stats`。身份只来自运行时归属（注册表→session header），不接受模型填写的 `preset`/`actor`。
- **六个学习回路**：① 经历捕获（`tools/result`→学习信号→`episodes/<根会话>.jsonl`，子代理按 parentSession 归并）；② 自动学习（工具「失败→改参成功」/ 子智能体白名单拒绝 → candidate 程序性经验，去重合并、重复强化）；③ 复盘巩固（`mind_reflect()` + `mind_learn(units, signalIds)` 溯源；顶层 Agent 空闲后后台一次受限 LLM 提炼，作者 `scibrain:reflect`）；④ 自动联想（回合开始注入 ≤3 条相关经验 + 常驻「思维结构 + 复盘提醒」上下文块）；⑤ 强化/修正（`mind_apply` helped/harmful、confidence 反馈）；⑥ 凝练（`mind_synthesize` → 导出并注册运行时技能）。
- **先验知识种子**：12 条来自仓库已验证方法论技能（机制发现、实验设计、科学评审、DSC 分析等），首次启动空 vault 一次性导入（`.seeded-v1`）。
- **SciBrain 面板**：侧栏「SciBrain」；「学习轨迹」tab（会话列表、信号卡片含失败/成功参数、实际改动路径与成功值、自动入库、沉淀结果）；概览学习统计卡（信号 / 待复盘 / 自动入库 / 应用 / 有帮助 / 有害）。
- **集成**：六专家 persona（cordis.patch.yml + presets）写入 SciBrain protocol；`skills/research-mind/SKILL.md` v2；五专家白名单 +`mind_reflect`（幂等升级段）；新路由 `GET /api/pm-mind/episodes|episode`；`verify-profile-boot` / `verify-agent-team` 同步。
- **实机验收（ustc/qwen-flash）**：会话 A（学习：自动入库 EX-7-3c8f；Agent 沉淀 EX-8/EX-9/CN-2）→ 会话 B（表征子智能体 `mind_recall` 后复用 A 会话的 EX-9/CN-2 并 `mind_apply(helped)`，再沉淀 EX-12/EX-13）→ 睡眠巩固会话 C5/E（不调用 mind_ 工具仍沉淀 3+3 条）。详见 `docs/polymechanism/acceptance/2026-12-28-scibrain-ustc-run.md`。

## 12 月能力审计修复（P0/P1/P2）

- **P0**：ISO 等温结晶专用工具 `pm_isothermal_crystallization_analyze`（真实 5 文件 t½/n/K/R² 与独立基线逐位一致）；`pm_mechanism_screen` 方向判据 `up/down/flat` 与 `coefficient_signs` 容错解析、warning 汇总、方向计入排名；`pm_tga_analyze` 时间单位推断（min/s）+ DTG 60× 交叉校验。
- **P1**：DSC 显式窗口/基线灵敏度 + 缺 mass 的 `requiredExample`；scientist 可登记证据；假设状态机非法转移返回最短合法链 `legalPathToTarget` + 分型 hint；`pm_experiment_plan` response 字段归一/示例；DMA QC 去重轴/平台排除流动塌陷/参考模量；`pm_literature_download` 一步 `kb_ingest`（domain/tags）；`pm_literature_read` 编码回退；导入器覆盖真实仪器导出（ISO/NONISO 多列/TGA 4 列/SGR/windows-1252/德式小数/缺失单元）——31/31 文件导入 QC 0 FAIL。
- **P2**：重复失败抑制与幂等（报告 dryRun/unchanged）、claimSupport 数值一致性校验、报告 JSON 错误上下文、成核 p 值格式/阈值透明、报告 lint（gaps/未引用数字/重复 KPI）。
- 新增技能 `kinetics-analysis`，更新 `mechanism-discovery` / `dsc-analysis` / `dma-analysis` / `instrument-import` / `data-analysis` / `thermal-analysis` / `kb-grounded-answer`。

## 第二轮验收问题收口（2.8.0）

- B：`pm_mechanism_query` 可解析只作为 `propose_edge` 端点存在的锚点（不再返回空图）；实机验证查询到刚建的边。
- C：新只读工具 `pm_hypothesis_query`（工具面 50→51）——收尾核对假设终态/报告引用。
- D：`pm_dsc_analyze` 自动识别降温段：放热峰记为 `melt_crystallization`（Tc），输出 `scanDirection` / `meltCrystallization` / `deltaHcJg`，不再误标 cold_crystallization。
- E：报告 `verdict` → Markdown 末行 `VERDICT: <判定>`、HTML 结论判定卡；缺失给 lint 提醒。
- F：`pm_knowledge_query` 增加 `projectId` / `domain` 过滤（避免跨项目混入）。
- G：`domain_route` 同分按 priority 排序，alternatives 扩到 5 条并带 priority，确认问题列出全部相近候选。
- H：kb-rag 1.6.8-pm4——已批准知识卡入库不再继承卡片正文引用的论文 DOI/year/journal。

## 验证

- Science selftest **83/83**、golden **15/15**；pm-core **34/34**、pm-research **77/77**、domain-router **24/24**、dsh-research-mind **92/92**；desktop 聚焦 9 个 spec **192/192**；`verify:profile` / `verify:agent-team` / `check:desktop-variants` 通过。
- 实机：会话 D（2.8.0 最终构建）验证 `pm_hypothesis_query`、`pm_mechanism_query` 端点与 SciBrain 全回路；会话 E 验证睡眠巩固。

## 说明

- 未处理（如实）：上下文压缩首轮超时（上游 harness 行为，未改子模块）；kb_search 卡片 score 显示（vendor 前端）。
- 仅改 Stable（`dsh-plugin-desktop`）；按 AGENT.md §7 fork 过渡期规则 **beta mirror pending**。
- Windows 安装包未签名（SmartScreen 会提示未知发布者）；更新校验依赖 GitHub 资产 SHA-256。
