---
name: fastpath-6curve
description: 六曲线标准快速通道：一次 manifest 调用批量完成 DSC/拉伸/WAXS/SAXS/FTIR/流变分析，自动出 QC 与 HTML 报告，避免逐条曲线反复试错和把大数组灌进上下文。
---

# 六曲线快速通道

## 何时用

- 用户一次给了多条曲线（典型：DSC 升温/降温、拉伸多根、WAXS 经向/纬向、SAXS/FTIR 若干），要求“都分析一下并出对比报告”。
- 想在 10 分钟内完成一轮标准分析并控制 token。

## 标准流程（一次成功）

1. **整理文件**：所有曲线放在同一工作区目录；每条曲线一个 CSV，第一行表头，数值列。仪器原始导出先用 `pm_import_instrument` 转 tidy。
2. **写 manifest**（JSON，路径相对 manifest）：
   ```json
   {
     "title": "PLA 六曲线快速分析",
     "curves": [
       {"id": "dsc-h2", "kind": "dsc", "path": "data/dsc_h2.csv",
        "x": "temperature_C", "y": "heat_flow_mW",
        "args": {"polymer": "pla", "heatingRateCPerMin": 10, "sampleMassMg": 1, "heatFlowUnit": "mW"}},
       {"id": "tt-am", "kind": "tensile", "path": "data/tt_am.csv", "x": "strain", "y": "stress_MPa"},
       {"id": "tt-cr", "kind": "tensile", "path": "data/tt_cr.csv", "x": "strain", "y": "stress_MPa"},
       {"id": "waxs-mer", "kind": "waxs", "path": "data/waxs_mer.csv", "x": "twoTheta_deg", "y": "intensity"},
       {"id": "waxs-equ", "kind": "waxs", "path": "data/waxs_equ.csv", "x": "twoTheta_deg", "y": "intensity"},
       {"id": "saxs", "kind": "saxs", "path": "data/saxs.csv", "x": "q_nm^-1", "y": "intensity", "args": {"qUnit": "nm^-1"}}
     ],
     "report": {"generate": true, "name": "six-curve-report"}
   }
   ```
3. **调用一次**：`pm_fastpath({manifestPath:'analysis/fastpath.json', outputDir:'reports/fastpath'})`。
   - 返回：每条曲线的 `metrics`、`qc`、`fullResultPath`、源文件 SHA-256；`report.htmlPath/markdownPath`。
   - 单条失败 → `status:PARTIAL`，看该条 `error`，修一条后重跑，不要重跑全部。
4. **只读摘要**：先看 summary 的标量；需要细节时只读对应 `curves/<id>.json`，不要把整条曲线数组或整个 curves 目录读进上下文。
5. **写结论**：自动报告是数据底稿。需要机理解释时，用证据链和假设（`pm_hypothesis_propose` / `pm_gate_check`），不要把“自动摘要”当机理结论。
6. **补自定义报告**：只有需要换叙事/加对比表时才调用 `pm_analysis_report`；payload 按工具描述里的 schema/example。

## 参数速查

- `dsc.args`：`polymer`, `heatingRateCPerMin`, `sampleMassMg`, `heatFlowUnit`(mW/mW/mg/W/g), `endothermSign`, `deltaH0Jg`, `tgRangeC`。
- `tensile.args`：`elasticWindow:[lo,hi]`, `yieldOffset`。
- `rheology`：频率扫描 `x=omega, y=G′, args.lossColumn=G″列名`；应变扫描 `args.mode:'strain'`；多温度再给 `args.temperatureColumn` 和 `referenceTemperatureC`。
- `waxs.args`：`haloCenter`, `peakCenters`, `haloWidth`, `peakWidth`。
- `ftir.args`：`peakCenters`。
- `saxs`：`qUnit` 为 `A^-1`（默认）或 `nm^-1`；`saxs_pro` 额外 `op`/`peakCenters`/`fitRange`/`maxPeaks`。
- 未知参数会直接报错并列出允许项；不要猜。

## 失败处理

- `column not found`：对照 CSV 表头改 `x`/`y`，或先用导入器。
- `unknown arg`：按报错里的 allowed 列表改名。
- `qc FAIL`：先修数据（单位/单调/NaN/间隙），不要“带病出数”。
- `PARTIAL`：只重跑失败曲线（把 manifest 缩到那一条，或修好后重跑整批——整批通常只要几秒）。

## 预算纪律（<10 分钟 / <500K token）

- 不逐条调用分析工具；一条 manifest 一次调用。
- 不回读原始 CSV；需要数值只读 `curves/<id>.json` 的目标字段。
- 不反复改报告模板：先用自动 HTML，再决定是否自定义。
- 6 条曲线的标准批处理本身是秒级；时间主要花在数据准备上，先把列名和单位核对一次。
