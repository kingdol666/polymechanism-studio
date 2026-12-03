---
name: rheology-analysis
description: SAOS 流变：频率扫描终端斜率/交点/Cross 零剪切黏度、应变扫描 LVE 上限、TTS+WLF 移位
whenToUse: 有旋转流变仪的 G′/G″ 频率扫描、应变扫描或多温度扫描数据时
metadata:
  domain: characterization
  version: 1
---

# 流变分析

## 实验与数据格式

- 实验：平行板/锥板夹具（熔体常用 25 mm 平行板，间隙 0.5–1 mm），先做应变扫描确定线性黏弹区（LVE），再在该应变下做频率扫描（0.01–100 rad/s，常配合多温度 10–20 °C 间隔）。氮气防降解。
- 导出：频率扫描 —— ω (rad/s)、G′ (Pa)、G″ (Pa)（有时附 η*）；应变扫描 —— γ (%)、G′；多温度 —— 每温度一组频率扫描并带温度列。
- 温度单位 °C；G 单位 Pa；ω 单位 rad/s（不是 Hz，Hz 需 ×2π 换算）。

## 步骤

1. `pm_rheology_analyze`：
   - 频率扫描：omegaColumn + storageColumn + lossColumn → 终端斜率、G′=G″ 交点、Cross 零剪切黏度 η0/τ/m。
   - 应变扫描：strainColumn + storageColumn → LVE 上限（G′ 跌 5%）。
   - 多温度：加 temperatureColumn（可 referenceTemperatureC）→ 逐温度移位因子与 WLF C1/C2。
2. 解读：
   - 终端区 G′∝ω²、G″∝ω¹ 是均相缠结熔体的判据；斜率明显低于 2/1 提示凝胶、相分离或降解。
   - 交点频率 ≈ 1/最长松弛时间；η0 与分子量 Mw^3.4 标度可用于批次比较（不可跨聚合物）。
   - WLF 的 C1/C2 只在参考温度附近 ~100 °C 窗口有效，外推必须注明。
3. 登记证据并报告 LVE 应变、温度序列与气氛。

## 陷阱

- 用非线性区数据做频率扫描 → G′ 偏低、η0 无意义；必须先报 LVE。
- 热降解：高温长时间扫描使 G′ 随时间漂移，需做时间扫描确认稳定。
- 滑移（尤其填充体系）表现为 G′ 整体偏低且随间隙变化；改变间隙复测可发现。
- 频率单位 Hz/rad/s 混用会使移位因子整体偏移。

## 自检清单

- [ ] 频率单位 rad/s、温度 °C 已确认
- [ ] LVE 应变已单独测定并报告
- [ ] 多温度扫描的参考温度已注明
- [ ] 热稳定性（时间扫描）已确认或标注风险
- [ ] 夹具/间隙/气氛已记录

## 报告输出（必做收尾）

调用 `pm_analysis_report` 生成 MD+HTML（G′/G″ 主曲线、交点与 WLF 参数表、结论），回复中给出两个文件路径。
