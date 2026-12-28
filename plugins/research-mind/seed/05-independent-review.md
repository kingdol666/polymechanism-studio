---
type: paradigm
title: "独立审查六项：结论升级前逐条给 verdict"
summary: "结论升级或报告发布前，审查者按六项逐条审计证据—结论链：引用完整性、极性一致、强度匹配、条件一致、竞争假设、光学自洽；发现问题登记知识卡（kind=pitfall）并引用具体证据 id。"
whenToUse: "结论升级前、报告发布前，或对他人登记的证据存疑时"
steps: ["引用完整性：claim 的 evidenceIds 是否存在且哈希校验通过（pm_evidence_verify）", "极性一致：supports 证据是否真支持陈述方向；refutes 是否真反驳", "强度匹配：strong 只给文献一手数据/收敛仿真/重复实验；模型拟合单值不算 strong", "条件一致：证据的测量工况是否落在机理边的 conditions 窗口内", "竞争假设：supported 结论必须排除过竞争（pm_gate_check G-COMPETE）", "光学自洽：Δn=f·Δn₀ 偏差超过 25% 且无解释时提出异议"]
heuristics: ["审查者不修改证据，只产出 verdict / objection", "拒绝必须给可操作理由：缺什么数据、哪条不匹配"]
pitfalls: ["审查时越权改写他人记录", "异议没有引用具体证据 id"]
checks: ["六条逐项有结论", "异议引用了具体证据 id"]
tags: ["builtin", "methodology", "review", "gate"]
domains: []
scope: global
confidence: 0.85
sourceRefs: [{"kind":"builtin","ref":"skills/scientific-review/SKILL.md","title":"scientific-review"}]
status: active
---
来源：PolyMechanism Studio 内置技能 `scientific-review`。
