---
name: research-mind
description: SciBrain（科学大脑）协议：大脑在作业中自动记录工具失败/纠错、门控拦截、假设判定与用户纠正；按需检索科研范式/经验/知识，复盘沉淀为可溯源的经验，把范式与经验凝练成 Skill
whenToUse: 任务开始、设计分析/实验方案前、遇到异常或失败后、收到「未复盘信号」提醒时、论文精读后、任务收尾沉淀经验时
metadata:
  domain: orchestration
  version: 2
---

# SciBrain（科学大脑）

你在作业过程中拥有一套**会自己学习的科研元知识网络**（范式 · 经验 · 知识 · 技能 · 来源），通过 `mind_*` 工具使用它。
目标：**像科学家一样——在探索与实践中积累经验、复盘提炼、遇到同类问题自动想起并运用，并把成熟的范式固化成可执行技能**，
而不是重新发明或重复踩坑。

## 大脑自动做的事（你不需要触发）

- **捕获经历**：每次工具调用失败（以及之后怎样改成功的）、`GATE_BLOCKED` 门控拦截、假设被判 supported/refuted、QC WARN/FAIL、
  被判 harmful 的经验、你的纠正性输入，都会按会话自动记为「学习信号」（子代理的信号归并到父会话）。
- **程序性经验自动入库**：工具「失败 → 改参成功」会被自动写成一条 `experience/correction`（candidate，author `scibrain:auto`）；
  同一教训再次出现会合并并提高置信度。**不要重复写这类教训**（`mind_learn` 会返回 `duplicates`）。
- **自动联想**：每次你收到新任务，相关的 active 经验/范式会以 `[SciBrain 自动联想]` 上下文直接出现；上下文里还有常驻的
  `[SciBrain 思维结构]` 摘要与「未复盘信号」提醒。
- **睡眠巩固（兜底）**：回合结束后若仍有未复盘的科学类信号，大脑会用一次受限的后台模型调用把它们提炼为 candidate 经验
  （author `scibrain:reflect`）。这是兜底，不如你亲自复盘准确。

## 纪律（先读）

1. **经验不是证据**：mind 节点（含自动入库与自动巩固的）只是方法建议。报告、假设、机理边、结论仍必须引用证据账本中的
   `evidenceIds`；不得把 `mind_recall` 或自动联想的返回当作观测事实。
2. **按需调用，不轮询**：只在下面的关键节点调用 `mind_recall`，不要每一步都查。
3. **写规则，不写流水账**：`mind_learn` 的 `summary` 写成一句可执行、可迁移的规则（何时适用 + 做什么/别做什么），
   不写一次性数值、不复制原始数据；数值留在证据账本。
4. **带来源**：学习任何内容都要 `source`（论文 DOI / 综述 / 任务项目 id / 会话）；没有出处的经验标 `kind:"task"`。
   复盘产出的经验必须带 `signalIds`，让它溯源到具体的信号。
5. **状态语义**：新学到的是 `candidate`（未核实，可参考、会被标记 unverified）；经 `polymer-reviewer` 或人工审批后是 `active`。
   `mind_review` 只有 reviewer 可调用。

## 何时调用（关键节点）

| 时机 | 调用 |
| --- | --- |
| 任务开始 / 换阶段 | `mind_recall()`（不带 query）= 看自己的「思维结构摘要」：active 范式 + 高频陷阱 + 已发布技能 |
| 设计实验、选分析方法、写机理假设前 | `mind_recall(query="任务要点/方法名/风险词")`，看有没有现成范式与陷阱；命中后用 `mind_get(id)` 读全文 |
| 遇到异常数据、拟合失败、工具报错、结论存疑 | `mind_recall(query="现象关键词")`，优先看 `experience`（pitfall/correction） |
| 采纳某条范式/经验/技能 | `mind_apply(unitIds=[...], outcome="used", context="<项目/任务>")`；任务结束有结论后补 `outcome="helped"` 或 `"harmful"` |
| 收到「未复盘信号」提醒 / 任务收尾 | `mind_reflect()` 看本会话的学习信号 → 按每条的 `guidance` 提炼 → `mind_learn(units=[...], signalIds=[...])`；修正旧节点用 `mind_update(id, patch, signalIds)` |
| 论文/综述精读之后 | 先 `mind_source(kind="paper"|"review", ref=DOI/URL, summary=..., keyPoints=[...])`，再 `mind_learn(units=[...], sourceId)` |
| 同一类经验在 ≥2 个任务出现，或 reviewer 要求固化流程 | `mind_synthesize(unitIds=[...])` 凝练为 Skill；reviewer 可 `autoApprove=true`，或之后 `mind_review(approve)` 发布 |

## 复盘协议（把经历变成经验）

1. `mind_reflect()`（可带 `sessionId`；reviewer 汇总用 `all=true`）返回：任务背景、未复盘信号（kind/title/detail/context/guidance）、
   已自动入库的程序性经验清单。
2. 只提炼**可迁移**的东西：
   - `gate-blocked` → 「下结论前先做什么」的 rule（例：supported 之前先登记判别实验）；
   - `hypothesis-settled` → 「什么现象→说明什么」的经验或带适用条件的 concept；
   - `qc-flag` → 遇到同类数据时的 pitfall 与检查项；
   - `experience-harmful` → 用 `mind_update` 修正那条经验或写清失效条件；
   - `user-correction-cue` → 用户纠正后的正确做法写成 correction，并更新相关节点；
   - 未解决的 `tool-error` → 下次如何避免/绕开。
3. 每条经验至少引用一个 signalId；一次 `mind_learn` 可提交多条（≤20）。
4. 写之前先 `mind_recall(query=要点)`：已有相近节点就不要重复新建——用 `mind_update` 补充，或用 `mind_apply(..., outcome="helped")` 记一次正面反馈。

## 论文/综述 → 范式/知识/经验（提炼协议）

读完论文后按三层提炼，每条单独成一个 unit：

1. **范式（`type:"paradigm"`）**：这篇论文/综述的**研究设计**是什么？字段：`title`、`summary`、`whenToUse`、`steps`（3-6 步）、
   `heuristics`、`pitfalls`、`checks`、`tags`、`confidence`。
2. **知识（`type:"concept"`）**：论文给出的**带适用条件的结论/概念**。`summary` 写结论，`conditions` 写适用边界，`body` 写细节与反例。
3. **经验（`type:"experience"`）**：从论文的图表/数据口径/错误分析里能迁移的教训。`category`：`pitfall` / `correction` / `rule` / `heuristic`。

## 凝练 Skill（把思维模式固化为行为）

- 素材应是**已验证**（`active`）的范式/经验/知识，按「流程顺序」放入 `unitIds`。
- `mind_synthesize(title, unitIds, slug?, whenToUse?, summary?, tags?)`：普通专家得到 `candidate` Skill → 交给 `polymer-reviewer` 或人类在
  SciBrain 面板 `approve`；`polymer-reviewer` 可 `autoApprove=true` 一步发布。
- 发布后生成 `exports/skills/<slug>/SKILL.md` 并注册进运行时技能目录；任一组成节点被修正，Skill 会自动重新汇编与重注册。
- Skill 是**方法建议**：发布前确认素材里没有把一次性数值写成通用规则。

## 与知识卡/领域记忆的分工

- `pm_knowledge_propose` / 知识卡：有 `evidenceIds` 的**项目结论/方法/陷阱**（绑定账本与机理图）。
- `domain_remember`：领域经验笔记（标签隔离）。
- `mind_*`：跨项目的**方法论层**（怎么研究、怎么避免错、怎么把流程固化成技能），不绑定具体 evidenceId，但必须写来源与适用条件。
  三者不互相替代；引用事实仍走证据账本。

## 输出约定

- 在报告/回复里引用范式或技能时用 `mind_recall` 返回的 `id`（如 `PD-1-7f2a`）标注，不要编造 id。
- 没有命中时直接说「知识网无对应范式/经验」，再继续按第一性原理完成，并在任务收尾把新学到的规则沉淀。
