---
type: experience
title: "假设状态不能跳转：按 legalPathToTarget 逐步补齐"
summary: "pm_hypothesis_transition 只接受合法链 proposed→conditional→under_test→supported/refuted（或→archived）；直接从 proposed 跳到 supported 会被拒并返回 GATE_BLOCKED 与 detail.legalPathToTarget，按该链逐步调用并在每一步给出 rationale。"
whenToUse: "准备用 pm_hypothesis_transition 迁移假设状态时"
category: pitfall
checks: ["迁移前确认当前状态在合法链上", "supported/refuted 前已有判别实验与至少 2 条证据（含 1 条 strong）且极性匹配"]
tags: ["builtin", "tooling", "hypothesis", "gate"]
domains: []
scope: global
confidence: 0.9
sourceRefs: [{"kind":"builtin","ref":"skills/mechanism-discovery/SKILL.md","title":"mechanism-discovery"}]
status: active
---
来源：PolyMechanism Studio 内置技能 `mechanism-discovery` §5；结论门控要求 discriminatingTest、≥2 条证据（≥1 条 strong）与极性一致。
