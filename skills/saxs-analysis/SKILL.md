---
name: saxs-analysis
description: SAXS 归约与结构参数：Guinier Rg、Porod 斜率与长周期估算
whenToUse: 需要纳米尺度结构（片晶周期/相关长度）证据时
metadata:
  domain: characterization
  version: 1
---

# SAXS 一维归约

## 步骤
1. `pm_saxs_analyze`（Guinier/Porod 基础归约）：背景扣除 → Guinier 窗口扫描（q·Rg≤1.3 约束）→ Porod 高 q 斜率。
2. `pm_saxs_pro`（扩展分析）：op=peaks 拟合相关峰（q*、d=2π/q*、Scherrer 相干长度 Lc=2πK/Δq）；op=porod 拟合 Porod 常数 Kp、不变量 Q 与比表面 S/V=πKp/Q；op=kratky 给出 q²I 峰位。q 单位用 qUnit 声明（nm^-1/A^-1）。
3. 解读：Porod 斜率 ≈ −4（清晰界面两相）；−3 左右（弥散界面/取向体系需各向异性处理）；偏离 −4 提示界面层存在。
4. 长周期 L = 2π/q*（q* 为相关峰位置，若有）；登记进 payload。
5. `pm_evidence_record`（kind=characterization）。

## 陷阱
- 未除背景的 Guinier Rg 系统性偏大
- 取向样品需分扇区平均，否则 Rg 是混合量

## 自检清单
- [ ] q 轴单位（Å⁻¹/nm⁻¹）与 Rg 单位一致
- [ ] Guinier 拟合窗口与 q·Rg 上限已报告
- [ ] 各向异性样品标注扇区

## 报告输出（必做收尾）
分析完成后，必须调用 `pm_analysis_report` 生成 MD+HTML 双报告（Guinier/Porod 曲线图、拟合窗口说明、结论与下一步），并在回复中同时给出两个文件路径。
