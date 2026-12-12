# PolyMechanism Studio 2.7.0

发布日期：2026-12-12　|　上一版本：v2.6.4（2026-12-12）

2.7.0 是**生产级增强**版本：按 `docs/polymechanism/plans/2026-12-12-production-enhancement-plan.md` 的 8 个 PR 合并，覆盖管理面、知识面、工具面、发布面与验证面。

安装包 SHA-256（Windows x64 Setup）：`ea1158b1921922b25dfade8bbf2ab444a65bd55b055f09ae3c8a74a9b99f2d59`（384,575,907 字节）

## 管理面

- **Agent & Skill 页面不再卡死**：`/state` 逐段预算（agents 1s / skills·models·sessions 2.5s / 标题 1.2s），标题扫描从 200 条降到 40 条；页面请求 20s 超时后显示可重试错误，而不是永久「正在读取…」。响应新增 `degraded`/`timings`，慢段可诊断。
- 页面原有的**按 agent 编辑工具白名单/技能/模型**在 2.7.0 起随该修复恢复可用。

## 知识面

- KB schema v6：`kb_ingest` 支持 `tags`（落 `docs.tags`，内容未变也可只更新标签）；`kb_search/kb_rag` 的 `filters.tags` 精确匹配。
- `pm_kb_note` 新增 `kbRoot` 与 `projectId`：笔记入库同时登记为项目证据账本的中性弱证据（`neutral/weak`，权限拒绝降级为 skipped）。
- **新工作区开箱**：`domain_bootstrap` 一步写 `domains/<id>/domain.json` + registry + active；文献页出现「初始化领域」按钮。文献页新增批量入库（目录/文件列表；留空=全部未入库 PDF）与「一键入库未入库 PDF」。
- **知识复用闭环**：知识卡可绑定 `projectId/domain/links.evidenceIds`；reviewer approve 后自动写 `knowledge-cards/` 并 `kb_ingest`（标签 `knowledge-card`/`kind:`/`scope:`/`project:`/`domain:`），后续 `kb_search` 可检索；工作台知识页显示来源项目/证据数/KB 归档状态。chief-route 技能加入「开工先 recall、收尾必须提卡」协议。

## 工具面

- **DSC 转变判据加固**：Tg 改为「二次基线 + logistic 台阶」拟合，只有漂移校正后的幅度过门、中点贴近对比极值、且不是窄而凸的基线下陷恢复时才接受；冷结晶的积分结束点必须早于熔融 onset 5 °C。PLA/phSQ 案例中的 80.9–85.3 °C 伪 Tg 与 164.9 °C 熔肩伪 Tcc 全部清零；真 Tg 弱于阈值时报 `null`，不猜。新增 `transitionGate` 回滚开关。
- **DMA 原厂导入**：Netzsch/TA 的 DMA TXT（E′/E″/tanδ）自动识别，GPa/kPa/Pa 归一到 MPa，`suggestedArgs` 直接喂 `pm_dma_analyze`；`.dm8d` 二进制给出明确的 ASCII 导出指引；`.xlsx/.xlsm` 用 stdlib 安全读取（拒绝 DTD/实体，记录页签），`.xls` 要求另存。
- **新工具 `pm_nucleation_analyze`**：POM/SGR 表 → 每样品 G（标准误/R²/p）、N 与 dN/dt → 与参照样对比给出 `heterogeneous-nucleation` / `growth-dominated` / `mixed`；缺 N 列明确判 `insufficient-nucleation-density`，不猜机理。

## 技能面

- 新技能：`dma-analysis`（频率/几何口径、高温伪峰）、`kinetics-analysis`（Avrami 秒制/拟合窗、Arrhenius 区间）、`knowledge-curation`（提卡/评审/入库纪律）。技能目录 27 个；专家 seed 自动升级（`UPGRADE_SKILLS_270`，skills-only，幂等）。

## 发布面

- 更新器**手动检查不再复用启动缓存**：每次点击重新请求 releases/latest；后台通知仍按版本去重。
- `scripts/release-check.mjs`：installer SHA-256、notes 必须含版本与 SHA、工作树/tag 检查、`gh release` 创建与 digest/latest 回读收拢为一条命令（默认 dry-run）。
- 签名规划文档（`docs/polymechanism/12-发布与代码签名.md`）：当前未签名，给 Azure Trusted Signing / OV / EV 选项与接入点。

## 验证与金标准

- 引擎 selftest **67/67**（新增：DSC 基线下陷非 Tg、熔肩非 Tcc、Netzsch DMA 导入、xlsx 页签、成核判别、缺 N 拒判）。
- 金标准 **15/15**（新增 PLA/phSQ TGA×3、DMA×2；PLA DMA 因 114 °C 流动伪峰被排除）。
- pm-research **67 tests / 19 files**；`verify:profile` / `verify:research`（真实向量 1/1）/ `verify:literature` / `verify:agent-team` 全过。
- `scripts/nightly-smoke.mjs`：一键跑 selftest+golden+pm-research，输出 JSON 报告。

## 已知边界

- FTIR/SAXS 金标准仍无真实论文夹具（无可提交的新 CC-BY 数据集）。
- token 预算面板未做；`ctx_budget`/`ctx_budget_tools` 工具可用。
- DMA tanδ 取峰仍为全局峰，高温流动伪峰需调用方截窗（技能已写明）。
