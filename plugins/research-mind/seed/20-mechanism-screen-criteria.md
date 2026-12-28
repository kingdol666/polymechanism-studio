---
type: concept
title: "机理筛选的默认判据阈值及其适用条件"
summary: "pm_mechanism_screen 默认接受判据：单响应 R² ≥ 0.8 且调整 R² ≥ 0.6；方向预测 |ρ| ≥ 0.25 且符号一致（flat 为 |ρ| ≤ 阈值）；每个机理覆盖全部 requiredResponses；参数符号约束违反即淘汰；留一交叉验证 RMSE 不得明显大于拟合 RMSE（否则视为过拟合）。"
conditions: ["这些是产品默认阈值；改动必须在报告里说明理由", "有重复测量时用 uncertaintyColumn 的标准差列做加权拟合", "样本量不足或 LOO RMSE 大于 1.5 倍拟合 RMSE 时，结论应标注过拟合风险"]
checks: ["存活机理通过 R²/adjR²/方向/参数符号/LOO 全部判据", "阈值若被改写已在报告中说明"]
tags: ["builtin", "mechanism", "statistics"]
domains: []
scope: global
confidence: 0.85
sourceRefs: [{"kind":"builtin","ref":"skills/mechanism-discovery/SKILL.md","title":"mechanism-discovery"}]
status: active
---
来源：PolyMechanism Studio 内置技能 `mechanism-discovery` §3「判据纪律」。
