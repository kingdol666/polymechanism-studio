---
type: experience
title: "异常值只标记不删除：IQR 1.5 倍规则"
summary: "探索性数据分析中用 IQR 1.5 倍规则识别异常并只做标记；确需删除时必须在报告里写明理由与剩余 n，每组有效样本数单列。"
whenToUse: "对实验或模拟数据做 EDA、发现离群点时"
category: rule
checks: ["异常点已标记而非静默剔除", "若删除：报告写明理由与剩余 n"]
tags: ["builtin", "data", "statistics"]
domains: []
scope: global
confidence: 0.9
sourceRefs: [{"kind":"builtin","ref":"skills/data-analysis/SKILL.md","title":"data-analysis"}]
status: active
---
来源：PolyMechanism Studio 内置技能 `data-analysis`（读入 → 列类型/缺失 → 异常值（IQR，标记不删除）→ 分布 → 相关 → 组间差异 → 效应量 → 证据登记）。
