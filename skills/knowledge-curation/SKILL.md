---
name: knowledge-curation
description: 何时把一次分析的结论沉淀为知识卡：证据绑定、项目/领域回链、评审与入库规则，以及不该写卡的情形
whenToUse: 案例收尾、`pm_analysis_report` 之后，或要把可复用方法/陷阱/决策写成知识卡时
metadata:
  domain: orchestration
  version: 1
---

# 知识沉淀（RSI 知识卡）

## 何时写卡

写卡的对象是**下一次同类任务能直接复用**的内容：

- `kind=fact`：有证据支持、跨样品稳定的定量事实（如"该体系 Xc 随含量上升"要有证据 ID）。
- `kind=method`：可复用的操作口径（如"分钟列必须换算成秒再拟合 Avrami"）。
- `kind=pitfall`：真实踩过的坑（如"仪器积分列全程≈0.04 → UNUSABLE，不许硬拟合"）。
- `kind=decision`：案例收尾的阶段结论/下一步（交接卡）。
- `kind=edge-candidate`：待评审的机理边候选（不能写成 established）。

**不写**：一次性数值、无证据的猜测、用户偏好、与已有卡重复的内容（服务端按标题+正文哈希去重）。

## 怎么写

1. `pm_knowledge_propose`：
   - `scope`：跨项目复用用 `global`；只属于本项目用 `project`；`agent` 仅限临时经验。
   - `title` 写"结论/口径"一句话；`body` 写条件、数值、证据 ID、适用边界。
   - `links.evidenceIds` 必须填本次证据（来自 `pm_evidence_query` / `kb_rag`）；`projectId` 回链项目；`domain` 绑定领域。
2. 派 `reviewer` 用 `pm_knowledge_review` 评审：`decision=approve` 要写理由；`reject` 必须给出原因。
3. approve 后系统自动把卡写入工作区 `knowledge-cards/` 并 `kb_ingest`（标签 `knowledge-card`、`kind:<k>`、`scope:<s>`、`project:<id>`、`domain:<id>`）。之后用 `kb_search` 的 `filters.tags=['knowledge-card','project:<id>']` 召回。

## 纪律

- 没有证据 ID 的结论只能写成 `gaps`/`nextActions`，不能写成 fact 卡。
- 被 reject 的卡保持 rejected；不得绕过评审直接把它写进 KB。
- 知识卡不是证据账本：引用结论时仍要回链 evidenceIds，不能只引用卡片。
- 同一结论更新时用新卡并在评审时 `reject`/`supersede` 旧卡（服务端要求只有 approved 卡可 supersede）。
