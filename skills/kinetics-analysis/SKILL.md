---
name: kinetics-analysis
description: 结晶/反应动力学的规范分析：Avrami（n/k/t½/诱导期）、Arrhenius（Ea）、等温/非等温口径与常见单位陷阱
whenToUse: 用户给等温结晶 DSC（相对结晶度-时间）、Avrami 图、速率-温度表，要求 n、t½、Ea 或机理解释时
metadata:
  domain: characterization
  version: 1
---

# 动力学分析（Avrami / Arrhenius）

## 数据口径

1. **Avrami 的时间按秒解释**：`pm_sim_crystallization`（model=avrami）把 time 列按**秒**读取，返回的 `halfTimeS` 也是秒。
   仪器积分列通常是分钟；先换算（×60）或分析前在 CSV 里建 `time_s` 列，并在报告里写"t½ = 36.7 min (2202 s)"。t=0 会被拒绝（对数发散），等温起点后从第一个正时间点开始。
2. **积分列不可用就标 UNUSABLE**：等温 DSC 的相对结晶度积分列若全程 ≈0.04（基线窗口失效），不要硬拟合；在报告里标"源数据缺陷"，改用其他温度或热台数据。
3. **相对结晶度**：X(t) 必须归一化到 0–1；用 ΔH(t)/ΔH∞。未完成结晶（平台未到）时外推 ΔH∞ 要标注方法。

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
