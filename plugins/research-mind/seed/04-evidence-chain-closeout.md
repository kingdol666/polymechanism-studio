---
type: paradigm
title: "证据链闭环收尾：登记→迁移→门控→报告"
summary: "任何分析结论收尾时按固定顺序闭环：pm_evidence_record 登记证据 → pm_hypothesis_transition 迁移假设状态 → pm_gate_check 过科研门控 → pm_analysis_report 出报告；报告结论必须带 evidenceIds。"
whenToUse: "完成一轮分析/筛选并准备给出结论或交付报告时"
steps: ["用 pm_evidence_record 把分析/筛选结果登记为证据（附数据路径与指标）", "用 pm_hypothesis_transition 迁移假设：存活→supported（附判别证据），淘汰→refuted/archived", "用 pm_gate_check(kind=hypothesis) 过门控，逐条看未通过的规则", "用 pm_analysis_report 生成 HTML+MD 报告，结论附 evidenceIds 与局限/缺口"]
heuristics: ["合法状态链：proposed→conditional→under_test→supported/refuted（或→archived）", "被门控拦截时按返回的 detail.legalPathToTarget 逐步补齐，而不是反复直接跳转"]
pitfalls: ["无证据断言：结论没有 evidenceIds", "把模拟输出当作测量证据", "跳过门控直接出报告"]
checks: ["每条结论都引用账本中的 evidenceId", "pm_evidence_verify 哈希校验通过", "门控逐条有结论"]
tags: ["builtin", "methodology", "evidence", "gate"]
domains: []
scope: global
confidence: 0.85
sourceRefs: [{"kind":"builtin","ref":"skills/mechanism-discovery/SKILL.md","title":"mechanism-discovery"}]
status: active
---
来源：PolyMechanism Studio 内置技能 `mechanism-discovery` §5 与 `scientific-review`。
