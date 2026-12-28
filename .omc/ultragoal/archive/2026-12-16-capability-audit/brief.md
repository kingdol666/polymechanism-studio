# PolyMechanism Studio — 智能体极限科研能力审计 + 实机作业 + 优化计划（2026-12-15）

目标：以「人类科学家最难的真实科研场景」对 2.7.1 + UI 增强版做实机作业，找出系统所有设计不合理与可优化空间（含工具调用优化空间），并给出完整执行与优化计划。

## 场景设计（最难的真实科研场景：审稿人复现性质询）
期刊 Major Revision：审稿人对 PLA/phSQ 稿件提出 5 条质疑，要求逐条定量答复：
1. 异相成核主导的归因：没有 N 直测，能否区分成核 vs 生长加速？给定量判据 + 判别实验设计（功效/每组样本量）。
2. DMA Tg 判读：PLA tanδ 114 °C / 7.39 是不是 Tg？窗口如何选？5 个样品的 tanδ Tg 与橡胶平台。
3. DSC 单位自洽：表头 mW/mg vs 绝对 mW，必须用 ΔHm°(PLA)=93.6 J/g 与 5 mg 做量纲核对并裁决口径。
4. 热稳定性：5 样品 Td/onset/残渣；“phSQ 不改善热稳定性”是否成立；2phSQ onset −21.7 K 与 5phSQ 467.9 °C 第二台阶怎么解释（异常登记、不静默剔除）。
5. 论文原文核对：本地 paper/paper.pdf 是数据仓库附带件（截断/损坏）。必须在线检索、下载开放获取原文（OA，DOI 10.1007/s10853-024-10328-w）、入库知识库（domain=pla-phsq），把 4 条论文主张逐条与原文对照（MATCH/PARTIAL/GAP + 数值依据；论文没给的写 GAP，不许猜）。

附加硬要求：独立从 31 个 raw 文件重算（禁读旧 analysis*/）；≥4 条竞争假设 + pm_mechanism_screen（coefficient_signs 需覆盖）+ hypothesis_transition（含纯 refuted）+ gate；知识卡 propose → reviewer approve → KB 检索验证；domain_remember → domain_recall(memoryId) 读回；报告末行 VERDICT。

## 本轮要实测的系统能力
- 文献：pm_literature_search → screen → download（OA 链）→ 入库 → kb_search/kb_rag（含向量）→ pm_literature_read 原文读取 → pm_literature_extract 证据化。
- 知识库：tags 过滤、向量/hybrid、知识卡 promotion 后可检索。
- 记忆：domain_remember/domain_recall/memoryId。
- 数据处理：DSC（非等温，单位陷阱/伪 Tg/Tcc）、TGA（异常台阶/负残渣）、DMA（伪峰窗口）、Avrami（等温 135 °C，截断窗）、SGR（Excel 时间串）、nucleation（缺 N 判定）。
- 机理分析：mechanism_screen 量化筛选、hypothesis 生命周期、gate、experiment_plan。
- 工具调用：从 session 日志统计调用次数/失败/重试/权限拒绝/参数错误/重复调用；找「何时该调什么工具」的优化空间。
- 设计不合理/可优化清单：代码位置 + 实测证据 + 优先级 + 修复方案。

## 环境事实
- dev 构建（repo lib/main.js）CDP 9335，KB_RAG_PYTHON=~/.pmstudio/kb-rag-venv；默认模型 qwen-flash。
- 工作区 D:/pm-acceptance/ga-6curve-2026-12-03，domain pla-phsq；旧分析目录 analysis/ analysis-qwen/ analysis-271/ 禁读。
- 预检发现：pm_literature_download 对 DOI 10.1007/s10853-024-10328-w 返回 OA_LINK_ONLY，因为 OpenAlex 给出的 green OA 仓库主机 upcommons.upc.edu 不在 EGRESS_HOST_ALLOWLIST；curl 实测该 URL 返回合法 PDF（5.0 MB）。需要修复后实测「检索→下载→读→入库→检索」全链。

## 交付
- ultragoal ledger：每个 goal 有 evidence。
- docs/polymechanism/acceptance/2026-12-15-referee-audit.md（实机作业结果 + 实测能力矩阵）
- docs/polymechanism/plans/2026-12-15-agent-capability-optimization-plan.md（全部设计问题 + 可优化清单 + 分级计划）
- 已修复项 + 回归验证；未修项进入计划。
