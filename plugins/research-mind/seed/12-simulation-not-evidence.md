---
type: experience
title: "模拟输出只能作为预测，不能替代测量证据"
summary: "pm_sim_* 的仿真结果用于为候选机理提供正向模型、参数初值和设计判别实验；报告里的机理结论必须来自实测证据账本，模拟与实测要明确区分并写明外推边界。"
whenToUse: "同时使用仿真与实验数据下结论时"
category: rule
checks: ["报告中的每个结论都引用实测 evidenceIds", "模拟结果单独标注为预测"]
tags: ["builtin", "simulation", "evidence"]
domains: []
scope: global
confidence: 0.9
sourceRefs: [{"kind":"builtin","ref":"skills/mechanism-discovery/SKILL.md","title":"mechanism-discovery"}]
status: active
---
来源：PolyMechanism Studio 内置技能 `mechanism-discovery` §5、§7。
