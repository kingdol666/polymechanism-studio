---
type: experience
title: "DSC 判读：Tg 取台阶中点，ΔHm0 必须注明来源"
summary: "Tg 取台阶中点（midpoint）而不是外推起始；只有一次升温且样品含热历史时 Tg 不宜直接引用（通常以第二次升温评定 Tg）；Xc = ΔHm/ΔHm0，ΔHm0 因晶型/文献而异，必须注明取值来源；升温速率不同时 Tm 与 ΔHm 不可直接跨文献比较。"
whenToUse: "从 DSC 曲线报告 Tg、Tm、ΔHm 或结晶度时"
category: rule
checks: ["Tg 取自哪一次升温已注明", "ΔHm0 取值来源已注明", "基线质量指标已报告（基线严重弯曲时说明）"]
tags: ["builtin", "dsc", "thermal"]
domains: []
scope: global
confidence: 0.9
sourceRefs: [{"kind":"builtin","ref":"skills/dsc-analysis/SKILL.md","title":"dsc-analysis"}]
status: active
---
来源：PolyMechanism Studio 内置技能 `dsc-analysis` 步骤 2 与陷阱。
冷结晶峰出现在 Tg 与 Tm 之间说明淬火不完全；Xc 引用熔融焓时注明是否含冷结晶修正。
