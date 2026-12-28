---
name: instrument-import
description: 把 Netzsch/TA DSC、Zwick/Instron 拉伸、FTIR/SAXS 仪器原始导出转成 tidy CSV + provenance，并在分析前跑 QC 门。用于“我有一台仪器导出的原始文件”类任务。
---

# 仪器导入与 QC 门

## 何时用

- 用户给的是仪器原始导出（`.txt`/`.csv`），不是已经整理好的 `temperature,heat_flow` 两列。
- 表头是德文/波兰文、十进制逗号、分号分隔、带 `##` 元数据、带多段扫描（升温/降温/二次升温）。
- 分析前需要证明数据可用：采样是否均匀、x 是否单调、单位是否合理、信噪比、基线漂移、是否削顶。

## 步骤

1. **先导入，不要手写解析器**：`pm_import_instrument({dataPath, outputDir, kind:'auto'})`。
   - 它嗅探格式/编码/分隔符，写 `<name>_tidy.csv` 与 `<name>_import.json`（源文件 SHA-256、列映射、单位、换算公式、QC、anomalies、suggestedArgs）。
   - **只有返回明确不支持/无法解析时**才写自定义 parser，并在报告与证据中记录 `UNSUPPORTED_FORMAT` 原因；禁止一上来就写 `parse_raw.py`。
   - 拉伸力/位移导出必须给 `gaugeLengthMm` 与 `areaMm2`；工具会拒绝猜截面。
   - 热流单位原样保留；用 `provenance.suggestedArgs.heatFlowUnit` 传给 `pm_dsc_analyze`。
   - TGA 2 列缺 Time/DTG 时传 `heatingRateCPerMin`（省略会尝试从文件名 `10oCmin` 推断）；输出 `derivedColumns` 标明合成列。
2. **看 QC 与 anomalies**：导入结果里的 `qc`、`anomalies`、`warnings`。
   - `qc.status=FAIL` 先查是哪一项（例如纯线性基线漂移会 FAIL baseline_drift），不要盲目出数；必要时换列/加窗。
   - `anomalies` 列出非 UTF-8 编码、同名多列、缺失/损坏单元格（如 Excel `[h]:mm:ss` 时间串）；报告里必须披露被剔除/标注的异常行。
3. **再分析**：用 tidy CSV 的列名与 `provenance.suggestedArgs` 调用对应分析工具。
   - DSC：`temperatureColumn`, `heatFlowColumn`, `heatFlowUnit`, `sampleMassMg`, `heatingRateCPerMin`, `polymer`（`mW/mg`/`W/g` 时 `sampleMassMg` 条件必填，工具会前置报错并给 requiredExample）。
   - ISO 等温 DSC：`provenance.suggestedArgs.isothermalCrystallization` → `pm_isothermal_crystallization_analyze`（`timeColumn`, `conversionColumn`）。
   - 拉伸：`strainColumn`（mm/mm）, `stressColumn`（MPa）。
   - 流变：`omegaColumn`, `storageColumn`, `lossColumn`。
   - SAXS：`qColumn`, `intensityColumn`, `qUnit`（导入器已把 Å⁻¹ 换成 nm⁻¹）。
   - SGR 球晶表：tidy 已是 `sample,time_min,radius_um`，直接喂 `pm_nucleation_analyze`。
4. **单独 QC**：对任意曲线可再跑 `pm_data_qc({dataPath, kind, xColumn, yColumn})`，它会把 QC 报告登记为证据。
5. **报告里写来源**：引用 `_import.json` 的源文件哈希、格式、单位、anomalies 与 QC 状态；不要只说“数据已清洗”。

## 格式速查

| 仪器/格式 | 识别特征 | 关键处理 |
| --- | --- | --- |
| Netzsch DSC | 首行 `##Temp./°C`（可能有 30+ 行 `#KEY:` preamble），制表符/分号，`1,23` 小数 | 多段/同名多列全部保留为 `heat_flow_*_1..N` 并写 `allHeatFlowColumns`；`suggestedArgs.heatFlowColumn` 默认最后一列 |
| Netzsch DSC ISO | 表头含 `Time/min` 与 `Integral(...)/%` | 输出 `temperature_C,time_min,heat_flow_mW_per_mg,integral_pct`；`suggestedArgs.isothermalCrystallization` 直给等温结晶工具 |
| TA DSC | `Temperature` + `Heat Flow (W/g)`，可能有 `Exo Up`、`Universal V` | 单位 `W/g` 原样记录，分析时传 `heatFlowUnit:'W/g'` |
| Netzsch DMA | `##Temp./°C` + `E'` + `E''`/`tan delta` | 归一为 `temperature_C,storage_MPa[,loss_MPa][,tan_delta]`；GPa/kPa/Pa 自动换算 |
| TA DMA | `Temperature` + `Storage Modulus` + `Loss Modulus`/`Tan Delta` | 同上；suggestedArgs 直接给 `pm_dma_analyze` 的列名 |
| `.dm8d` | Netzsch 二进制 | 不解析；要求在 Proteus 导出 ASCII/TXT（含 E′/E″/tanδ 列） |
| `.xlsx/.xlsm` | Excel 工作簿 | 自动读（拒绝 DTD/实体）；`sheetName` 指定页签，provenance 记录用到的页签；`.xls` 需另存 |
| Zwick testXpert | 波兰/德文元数据、`$` 分段、`;` 分隔 | `Wydłużenie`(mm)/`Siła`(N) → 除以标距/截面 |
| Instron | `Extension (mm)` + `Load (N)` | 同上；若已是 strain/stress 则不再换算 |
| TGA CSV | `Temp.; Time/min; Mass/%; DTG/(%/min)`，或仅 `Temp.; Mass/%` | 有 Time/DTG 保留；2 列时按 `heatingRateCPerMin` 合成 `time_min` 与数值 DTG 并标注 derivedColumns |
| SGR 球晶表 | `Time, min` + `Spherulite radius, um` | 输出 `sample,time_min,radius_um`（sample 取自文件名）；损坏时间串行记入 anomalies 并剔除 |
| 流变 CSV | `frequency`/`strain` + `storage modulus` + `loss modulus` | 频率 Hz 自动 ×2π 转 rad/s；应变保留 % |
| FTIR CSV | `Wavenumber (cm-1)` | 横轴可降序，QC 允许 |
| SAXS CSV | `q (A^-1)` 或 `q (nm^-1)` | Å⁻¹ 自动 ×10 到 nm⁻¹ |

## 陷阱

- 不要把 `mW/mg` 当 `mW` 直接算 J/g：必须给 `sampleMassMg` 并传 `heatFlowUnit`。
- 不要用文件名猜样品质量或截面积；拿不到就问用户（`#SAMPLE MASS /mg:` preamble 会被导入器自动提取到 suggestedArgs）。
- 多段 DSC 不要把所有段拼起来分析；一段一个文件/一次调用；同名多列用指纹判断段身份后再选列。
- 负应变/初始力偏置不要擅自平移；保留原样并在报告里说明。
- 仪器导出常是 windows-1252/latin-1（`°C` 字节）；导入器自动回退解码并在 anomalies 记录。不要用通用 `read` 工具读原始仪器文件（可能报 invalid UTF-8）。
- 导入写盘只写 `outputDir`，不要改源文件。

## 自检

- `_import.json` 存在且 `sourceSha256` 与源文件一致。
- `qc.status` 不是 FAIL；WARN 项已写进报告。
- 分析工具的输出里 `conversion.heatFlowUnit` 与导入建议一致。
- 报告引用了 provenance，而不是“我解析了文件”。
