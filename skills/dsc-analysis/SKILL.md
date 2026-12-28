---
name: dsc-analysis
description: DSC 热分析：Tg/Tm/冷结晶识别、ΔHm 与结晶度计算（ΔHm0 查表）
whenToUse: 需要热转变、结晶度或熔融焓证据时（升温曲线，一次扫描）
metadata:
  domain: characterization
  version: 1
---

# DSC 分析

## 实验与数据格式

- 实验：称取 5–10 mg 样品封入铝坩埚，以恒定速率（常用 10 °C/min，结晶度按同一速率比较）从室温升到熔点以上 30–50 °C。氮气吹扫。第一次升温记录热历史，通常以第二次升温评定 Tg（消除热历史）。
- 导出：两列表格 —— 温度 (°C) 与热流 (mW)。不同仪器吸热方向不同（TA 常见吸热向下，Mettler 常见向上）；`endothermSign=-1` 表示吸热峰向下（默认）。
- 关键参数：升温速率（换算 J/g 必需）与样品质量 mg。

## 步骤

1. `pm_dsc_analyze`：dataPath + temperatureColumn/heatFlowColumn + polymer（查 ΔHm0 表：pe/pp/pet/pla/pva/pa6/pcl/pvdf…，可 deltaH0Jg 覆盖）+ heatingRateCPerMin + sampleMassMg + endothermSign。
   - `heatFlowUnit=mW/mg` 或 `W/g` 时 `sampleMassMg` 条件必填；缺了会直接返回 INVALID_ARGUMENT + requiredExample，按示例补参后一次成功。
   - 积分窗与基线可显式覆写：`meltingWindowC:[lo,hi]`、`coldCrystallizationWindowC:[lo,hi]`、`baselineMode:'robust_quadratic'|'linear'`；工具返回 `windowsUsed`、`baselineUsed`、`baselineSensitivity`（线性 vs 二次基线 ΔHm 差 %）。自动窗与文献宽窗差异大时，双口径报告并注明主口径。
2. 解读：
   - Tg = 台阶中点（midpoint），不是外推起始；报告 onset/end 供审计。
   - Tm = 熔融峰温；ΔHm = 峰面积/速率/质量；Xc = ΔHm/ΔHm0。
   - 冷结晶峰（cold_crystallization）出现在 Tg 与 Tm 之间，说明淬火不完全；Xc 引用熔融焓时注明是否含冷结晶修正。
3. 登记证据（工具默认 record=true），报告里同时给出 T、ΔHm、Xc 与基线质量指标。

## 陷阱

- 基线斜率大且未扣 → ΔHm 系统偏差；工具内置迭代多项式基线，但基线严重弯曲仍应报告质量指标。
- 升温速率不同 → Tm 与 ΔHm 不可直接跨文献比较；同一结论必须在相同速率下。
- ΔHm0 因聚合物品型/文献而异（PE 293、PP 207、PET 140、PLA 93.6、PVA 138 J/g）；必须注明取值来源。
- 只有一次升温且样品含热历史时，Tg 不宜直接引用。

## 自检清单

- [ ] 温度单位 °C、热流单位 mW 已确认
- [ ] 吸热方向已确认（endothermSign）
- [ ] 升温速率与质量已提供（否则 ΔHm/Xc 为空）
- [ ] ΔHm0 取值来源已注明
- [ ] Tg 取自哪一次升温已注明

## 报告输出（必做收尾）

分析完成后调用 `pm_analysis_report` 生成 MD+HTML（热流曲线、峰位标注、ΔHm/Xc 表、结论与下一步），回复中给出两个文件路径。
