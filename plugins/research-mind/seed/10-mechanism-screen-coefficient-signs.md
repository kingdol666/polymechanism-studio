---
type: experience
title: "pm_mechanism_screen 的 coefficient_signs 必须带系数名"
summary: "写参数符号约束时用 {\"b1\": \">0\"}、[\"b1>0\"] 或 [{\"coefficient\":\"b1\",\"sign\":\">\"}]；裸的 [\"+\"] 会返回 INVALID_HYPOTHESES。线性单因子斜率系数名是 b1、截距是 a；power 形式是 A/p；exp_saturation 是 a/k。"
whenToUse: "为 pm_mechanism_screen 的假设 JSON 写 coefficient_signs 时"
category: pitfall
checks: ["调用返回 ok:true 且输出含 directionChecks", "系数名与所用函数形式匹配"]
tags: ["builtin", "tooling", "mechanism"]
domains: []
scope: global
confidence: 0.9
sourceRefs: [{"kind":"builtin","ref":"skills/mechanism-discovery/SKILL.md","title":"mechanism-discovery"}]
status: active
---
来源：PolyMechanism Studio 内置技能 `mechanism-discovery` §3。
方向词只用 up / down / flat（也接受 + / −）：up 需 ρ ≥ +0.25，down 需 ρ ≤ −0.25，flat 需 |ρ| ≤ 0.25。
