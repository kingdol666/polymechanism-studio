---
name: kinetics-analysis
description: 结晶/反应动力学的规范分析：Avrami（n/k/t½/诱导期）、Arrhenius（Ea）、等温/非等温口径与常见单位陷阱
whenToUse: 用户给等温结晶 DSC（相对结晶度-时间）、Avrami 图、速率-温度表，要求 n、t½、Ea 或机理解释时
metadata:
  domain: characterization
  version: 1
---

# 动力学分析（Avrami / Arrhenius）

## 等温 DSC（ISO）：先认 Integral(%) 列

- 等温结晶仪导出的 `Integral(..., min)/%` 列就是仪器自动归一的相对结晶度 X(t)（0→100%）。**不要因为热流峰前被裁切或首行即峰值就断言 t½/Avrami 缺失**——先检查同表的 Integral/conversion 列。
- 一键工具：`pm_isothermal_crystallization_analyze({dataPath, timeColumn?, conversionColumn?, timeUnit:'min', fitMin:0.05, fitMax:0.8})`。建议先用 `pm_import_instrument` 转 tidy：ISO 文件自动输出 `time_min` + `integral_pct`，并在 `provenance.suggestedArgs.isothermalCrystallization` 给出列名。
- 返回：`onsetMin`、`halfTimeMin`（Avrami 拟合主值 (ln2/K)^(1/n)，相对 onset）、`halfTimeCrossingMin`（50% 交点插值）、`n`、`K`（s⁻ⁿ；`KPerMinN=K·60ⁿ`）、`r2`、`rowsUsed`、`monotonic`、`warnings`（峰前截断 / 未到 90% / 首点 >2% / 非单调）。
- 写 GAP 前必须逐列核验：每列非空数、min/max、单调性，并专项检查列名含 `Integral` / `Conversion` / `degree` / `X` 的列；只有这些列都缺失或损坏时才可写数据缺口。
- `pm_sim_crystallization` 仍是底层拟合器（tidy CSV：time 按**秒**、crystallinity 0–1）；等温 DSC 优先用上面的专用工具，单位陷阱由它处理。

## 数据口径

1. **底层 Avrami 的时间按秒解释**：`pm_sim_crystallization` 把 time 列按**秒**读取，返回 `halfTimeS` 也是秒；仪器分钟列需 ×60 或直接用 `pm_isothermal_crystallization_analyze`。
2. **积分列不可用要有逐列证据**：只有在逐列核验后确认 Integral/conversion 列不存在、全空或严重损坏时才标 UNUSABLE；报告中写出检查过的列名与证据（不要只说“看不到上升支”）。
3. **相对结晶度**：X(t) 归一化到 0–1（percent 自动 /100）；用 ΔH(t)/ΔH∞。未完成结晶（平台未到 90%）时工具会 warning，报告里必须写清外推方法与不确定度。

## Avrami

- 模型：X(t) = 1 − exp(−k·t^n)；`pm_avrami_fit` 返回 n、k、t½ 与拟合窗口。
- **n 的解释**：n≈2 常为二维盘状生长+异相成核；n≈3 为三维球晶；n 偏离整数说明扩散控制/混合机制。不要把 n 当成"成核密度"。
- t½ = (ln2/k)^(1/n)，单位必须与 timeUnit 一致；报告写"t½ = 36.7 min"而不是裸数字。
- 拟合窗口：X∈[0.05, 0.8]（避开诱导期与碰撞/二次结晶区）；窗口改变会移动 n/k，必须记录。

## Arrhenius

- `pm_arrhenius_fit`：ln(value) = ln(value0) − Ea/(RT)；温度单位 C/K 由 `temperatureUnit` 指定，内部转 K。
- 只用单一 Arrhenius 区间的数据；WLF/VFT 区间（Tg 附近）不要硬套，否则 Ea 会虚高。
- 报告给 Ea (kJ/mol)、指前因子、R²、温度范围；外推超出测量窗口 20 °C 以上要标注不确定度。
- 对照文献 Ea 时写清对象（松弛/黏度/结晶生长），不同过程的 Ea 不可直接比较。

## 与成核/生长联合

- 结晶加速要拆成"成核↑"与"生长↑"：等温 t½↓ + Xc↑ 只是现象；用 POM 的 G=dR/dt 与 N 直测做 `pm_nucleation_analyze`，缺 N 就写"不可判别"。
- 机理解释必须给竞争假设与判别观测，不要从 n 或 Ea 单独下结论。

## 自检

- [ ] 时间单位与 t½ 单位一致并写明
- [ ] 拟合窗口、X(t) 归一化方法、ΔH∞ 处理方法都记录
- [ ] t=0/无效积分列已剔除或标 UNUSABLE，未静默剔除
- [ ] Ea 只在单一 Arrhenius 区间解释
