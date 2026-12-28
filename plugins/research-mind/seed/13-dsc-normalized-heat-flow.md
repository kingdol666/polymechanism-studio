---
type: experience
title: "DSC 分析：热流单位为 mW/mg 或 W/g 时必须给样品质量"
summary: "调用 pm_dsc_analyze 时若 heatFlowUnit 是 mW/mg 或 W/g，sampleMassMg 为必填，否则直接返回 INVALID_ARGUMENT + requiredExample；按示例补参后一次成功。升温速率与样品质量是换算 J/g 的必需参数。"
whenToUse: "调用 pm_dsc_analyze 且热流列已是归一化单位（mW/mg、W/g）时"
category: pitfall
checks: ["温度单位 °C、热流单位已确认", "吸热方向已确认（endothermSign）", "升温速率与质量已提供，否则 ΔHm/Xc 为空"]
tags: ["builtin", "dsc", "tooling", "units"]
domains: []
scope: global
confidence: 0.9
sourceRefs: [{"kind":"builtin","ref":"skills/dsc-analysis/SKILL.md","title":"dsc-analysis"}]
status: active
---
来源：PolyMechanism Studio 内置技能 `dsc-analysis` 步骤 1 与自检清单。
不同仪器吸热方向不同（TA 常见吸热向下，Mettler 常见向上）；endothermSign=-1 表示吸热峰向下（默认）。
