---
name: dma-analysis
description: DMA 温度/频率扫描的规范做法：tanδ Tg、E′ 橡胶平台、交联密度、频率/几何口径与高温伪峰处理
whenToUse: 用户给 DMA 导出（Netzsch/TA，含 E′/E″/tanδ）要做 Tg、平台模量、交联密度，或要把 DMA 与 DSC 的 Tg 对照时
metadata:
  domain: characterization
  version: 1
---

# DMA 分析

## 输入与口径

1. **先导入再分析**：仪器原厂导出（Netzsch/TA）用 `pm_import_instrument` 转 tidy CSV。
   - Netzsch `.dm8d` 是二进制：要求在 Proteus 导出 ASCII/TXT（Temp./°C、E'/MPa、E''/MPa、tan delta）。
   - `.xlsx/.xlsm` 可直接导入；多页工作簿用 `sheetName` 指定页签（provenance 会记录页签）。
   - 导入器把 GPa/kPa/Pa 归一到 MPa，并在 `suggestedArgs` 里给出列名。
2. `pm_dma_analyze` 参数：
   - `storageColumn` 必填；有 `tanDeltaColumn` 直接取 tanδ 峰，否则由 `lossColumn` 的 E″/E′ 导出；只有 E′ 时退化为对数斜率拐点（低置信，报告须标注）。
   - `plateauRangeC` 显式给橡胶平台窗口；不给时默认 [Tg+20, min(Tg+60, 扫描终点)]；平台统计默认忽略 E′ < max(E′)×1% 的流动塌陷点（`plateauMinFractionOfMax` 可调）。
   - `duplicatePolicy`：默认 `none` 保留仪器多周期重复温度行（QC 始终在唯一温度轴上计算，不再误报 sampling FAIL）；可设 `mean|max|first`。返回 `quality.duplicateTemperatureRows`。
   - `storageModulusAtReferenceC` 默认插值 25/40/60/80/100 °C；`densityKgM3` 给出时才计算 Mc。

## 判定纪律

- **tanδ Tg 是频率相关的**：报告必须写频率、升温速率、应变振幅、样品几何；不能与 DSC Tg 直接互换。
- **高温伪峰**：流动/熔融区的 tanδ 抬升会盖过 Tg（PLA 案例全局峰 114 °C vs 40–90 °C 窗口主峰 66 °C）。先看 E′ 是否已进入流动区，必要时用窗口取峰，并在报告并列记录"全局峰 vs 窗口峰"。
- **整数量化数据**：E′ 只有整数分辨率时噪声估计会归零（2.6.4 起 SNR 输出 null 而不是 Infinity）；不要用 SNR 当通过判据。
- 交联密度 ν = E′/(3RT) 只在橡胶平台有效；平台窗口压到熔融区会把 ν 高估几个数量级。

## 输出与证据

- 证据里写清：文件路径/SHA-256、列映射、频率/几何、Tg 取峰方式（tanδ 峰/窗口）、平台窗口、ν 与 Mc。
- 一个样品一次调用；多频率/多应变分别分析，不要拼接不同条件的曲线。
- 与 DSC 对照时，写"tanδ Tg (f=1 Hz) = X °C；DSC Tg = Y °C"，不要合并成单一 Tg。

## 自检

- [ ] `pm_import_instrument` 的 `qc.status` 不是 FAIL；WARN 已写入报告
- [ ] 报告给出了频率、升温速率、应变振幅、几何
- [ ] tanδ 取峰方式与窗口写清楚；伪峰与真 Tg 都记录
- [ ] 平台窗口未落在熔融/流动区
