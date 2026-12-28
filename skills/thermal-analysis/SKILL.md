---
name: thermal-analysis
description: TGA / DMA / Arrhenius：失重台阶、tanδ Tg、橡胶平台、交联密度与活化能
whenToUse: 需要热稳定性、动态力学转变、橡胶平台/交联密度或松弛活化能时
metadata:
  domain: characterization
  version: 1
---

# 热分析扩展（TGA / DMA / Arrhenius）

## TGA

- 输入：温度 (°C) + 质量（% 或 mg）；必须确认 `massUnit` 与升温速率。
- `pm_tga_analyze` 返回：`onsetC`（总失重 5% 交点）、`tdC`（DTG 峰）、`dtgPercentPerMin`/`dtgPercentPerC`、`residuePercent`、`massLossPercent`、分步失重表、`dtgUnitCrossCheck`、QC。
- **时间单位**：`timeUnit` 省略时自动推断（列名 `Time/min`→min；否则用时间跨度 vs (Tmax−Tmin)/升温速率：≈1 为 min，≈60 为 s）；推断结果写入 `conditions.timeUnitSource/timeUnitInferred`。若传 `dtgColumn`（如导入器给的 `dtg_percent_per_min`），会与数值微分做交叉校验；比值≈60 → `status=suspected_time_unit_60x` + warning，必须修正 timeUnit 后重算。
- 报告：注明气氛（N2/air）、升温速率、样品质量；多步失重时不要只报一个 Td，列 steps；2 列 TGA 的合成 time/DTG 来自 `derivedColumns`，报告须注明是数值微分而非仪器 DTG。
- 陷阱：浮力/气流造成表观增重；质量单位 mg 必须给初值；onsetFraction 改变会移动 onset，报告里写明。

## DMA

- 输入：温度 (°C) + 储能模量 E′ (MPa)；可选 E″ (MPa) 或 tanδ 列（`tanDeltaColumn`）。有 tanδ 列时直接取峰；只有 E′ 时退化为对数斜率拐点，必须在报告里标注为低置信。
- `pm_dma_analyze` 用 tanδ 峰给 Tg，并用 `plateauRangeC` 窗口取橡胶平台中位 E′。高温流动/熔融伪 tanδ 峰要先截窗口或在报告中并列记录。
- 交联密度：ν = E′/(3RT)（E′ 用 Pa）；给出密度时才计算 Mc。
- 报告：注明频率、升温速率、应变振幅、样品几何；tanδ Tg 与 DSC Tg 不可直接互换（频率依赖）。
- 陷阱：E′ 跨度可达 3 个数量级，QC 的 SNR 不作为通过判据；平台窗口必须避开熔融/流动区。

## 成核 vs 生长（POM/SGR）

- 输入：`sample,time,radius_um[,density_per_mm2]`；`pm_nucleation_analyze` 给每样品 G（含标准误/R²/p）与 N。
- 判据：N 上升 ≥25% 且 G 无显著变化 → 异相成核；G 变化 ≥10%（差异 p<0.05）且 N 未升 → 生长主导；缺 N 列 → 明确报 `insufficient-nucleation-density`。
- 报告：注明等温温度、球晶计数区域、POM 视场数；G 与 N 不能互相替代，结论需重复实验支撑。

## Arrhenius

- 输入：温度 (°C 或 K) + 正值（松弛时间 s / 黏度 / 速率）；`pm_arrhenius_fit` 返回 Ea (kJ/mol)、指前因子、R²。
- 模型：value = value0·exp(Ea/RT)；只适用于单一 Arrhenius 区间，WLF/VFT 区不要硬套。
- 报告：给温度范围、点数、R²；外推超出测量窗口 20 °C 以上要标注不确定度。

## 自检清单

- [ ] TGA 质量单位/气氛/升温速率已确认
- [ ] DMA 平台窗口与频率已注明
- [ ] Arrhenius 温度单位与正值列已确认
- [ ] 不把 TGA onset、DMA tanδ Tg、DSC Tg 混为同一个量

## 报告输出

分析后调用 `pm_analysis_report`，给出曲线/峰位、参数表、适用区间与下一步。
