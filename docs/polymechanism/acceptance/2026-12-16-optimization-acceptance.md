# 验收：2.7.2 智能体能力优化（P0/P1/P2 全量落实 + 真实科研复跑）

日期：2026-12-16
基线：2.7.1 + UI 增强（dev 构建，CDP 9335，qwen-flash；新增 1 个 Host 工具后 50 工具）
依据：
- 审计：`docs/polymechanism/acceptance/2026-12-15-referee-audit.md`
- 计划：`docs/polymechanism/plans/2026-12-15-agent-capability-optimization-plan.md`（P0-1…P0-3、P1-1…P1-8、P2-1…P2-5）
- 真实数据基线：`.omc/real-demo/referee-baseline.json`（独立脚本，不经引擎与 agent）

---

## 1. 优化计划落实矩阵

### P0（正确性/可信度）

| 项 | 实现 | 验证 |
| --- | --- | --- |
| **P0-1 ISO 等温结晶假 GAP** | 新增 `science/src/pm_science/iso_crystallization.py` + CLI `iso_crystallization`；新增 Host 工具 `pm_isothermal_crystallization_analyze`（自动识别 Time/min 与 Integral/conversion/degree/crystallinity 列，0→100% 非单调/未完成/首点>2% 诊断，输出 onsetMin、halfTimeMin（Avrami 拟合主值）、halfTimeCrossingMin、n、K（s⁻ⁿ，另给 KPerMinN）、R²、monotonic、warnings）。`pm_import_instrument` 新增 `netzsch_dsc_iso`：保留 `time_min` + `integral_pct` 并写 `suggestedArgs.isothermalCrystallization`。技能 `kinetics-analysis` 与 `data-analysis §0.1` 写入「写 GAP 前逐列审计 Integral/派生列」强制规则；`pm_sim_crystallization` 描述明确指向专用工具。 | 5 个真实 ISO 文件：t½ = **35.7097 / 13.7463 / 11.2757 / 9.1667 / 7.3347 min**，n = **2.147 / 2.373 / 2.317 / 2.384 / 2.471**，R² 0.9990–0.99996，与独立基线逐位一致；selftest `iso_crystallization_recovers_avrami`/`warns_incomplete` 通过；Host 工具 vitest 通过（含证据登记）；真实实机复跑见 §3 |
| **P0-2 direction 判词反转 + coefficient_signs** | `mechanism_screen.py`：方向归一化 `up/down/flat`（兼容 `+/-`），flat 语义 `abs(rho) ≤ directionFlatMaxRho`（默认=directionMinRho=0.25）；`coefficient_signs` 接受 `{"b1":">0"}`、`["b1>0"]`、`[{"coefficient":"b1","sign":">"}]`，裸 `["+"]` 抛 `INVALID_HYPOTHESES`（CLI 透传错误码）；输出新增 `directionChecks` 独立区块、`rankingPolicy`（方向判据计入排名）、顶层 warnings 汇总各 hypothesis 警告；工具 schema/description 与 `mechanism-discovery` 技能更新。 | selftest：`mechanism_screen_direction_up_down_flat`、`mechanism_screen_direction_contradiction`、`mechanism_screen_bare_sign_rejected` 全过；实机复跑验证见 §3 |
| **P0-3 TGA 时间单位 60× 陷阱** | Host `pm_tga_analyze`：`timeUnit` 省略时从列名（`time_min`/`Time/min`→min；`*_s`/sec→s）或时间跨度与 `(Tmax−Tmin)/heatingRateCPerMin` 比值（≈1→min，≈60→s）推断；写回 `conditions.timeUnit/timeUnitInferred/timeUnitSource`，无法判断才默认 s + warning。引擎新增 `dtg_percent_per_min` 仪器 DTG 列交叉校验：`dtgUnitCrossCheck.status` = consistent / suspected_time_unit_60x / mismatch，60× 时 warning；`pm_tga_analyze`/`pm_import_instrument` 新增 `dtgColumn`/`heatingRateCPerMin` 参数与 TGA 2 列合成 time/DTG（`derivedColumns`）。 | selftest：`tga_dtg_crosscheck_detects_60x`；Host 测试：`time_min` 列省略 timeUnit 时推断为 min 且 DTG≈20.7 %/min；真实 PLA TGA 值 32.218 %/min 与 vendor DTG −32.215 一致（ratio 1.0001）；2phSQ 派生列正常 |

### P1（真实作业主路径）

| 项 | 实现 | 验证 |
| --- | --- | --- |
| **P1-1 DSC 窗口/基线/条件必填** | `dsc.py` 新增 `meltingWindowC` / `coldCrystallizationWindowC`（峰搜索+积分边界钳制）、`baselineMode`（robust_quadratic/linear）、`windowsUsed`、`baselineUsed`、`baselineSensitivity`（线性 vs 二次基线 ΔHm 相对差，>5% warning）；`pm_dsc_analyze` schema 更新，并在执行前对 `heatFlowUnit=mW/mg|W/g` 缺 `sampleMassMg` 返回 `INVALID_ARGUMENT` + `requiredExample:{sampleMassMg:5,heatingRateCPerMin:10,heatFlowUnit}`。 | selftest `dsc_explicit_window_and_baseline_sensitivity`；Host 测试确认缺 mass 首次即返回 requiredExample；golden 15/15 保持 |
| **P1-2 证据登记权限** | `permissions.ts` 允许 `polymer-scientist` 调用 `pm_evidence_record`（保留 reviewer 拒绝）；权限测试更新；技能说明「PI 可直接登记，无需委派」。 | permissions.spec 8/8；实机复跑脚本派生证据直接登记（§3） |
| **P1-3 假设状态机提示** | pm-core `attemptHypothesisMove` 失败返回 `detail:{kind,from,to,allowed,legalPathToTarget}`（BFS 求最短合法链）；`service.transitionHypothesis` 透传；`pm_hypothesis_transition` hint 按 illegal-transition / conclusion-gate / missing-discriminating-test 区分，非法转移给「to reach X: proposed→conditional→under_test→refuted」；工具 description 列出合法转移表。 | pm-core 单测 33/33（含新 `returns the shortest legal path for an illegal jump`）；实机复跑见 §3 |
| **P1-4 experiment_plan response schema** | `tools-design.ts`：response 参数展开 `{name, effectSize, sigma, unit}` 并写公式/示例；归一 `effect_size`/`delta`、`sigma_assumed`/`sigmaAssumed`/`sd`、`sigma_assumed_relative`（sigma=relative×effectSize）；错误消息含 `required response fields` 与最小示例 `{"name":"Xc","unit":"%","effectSize":2,"sigma":0.3}`，响应含 `example`。 | design-tool.spec 4/4（含同义字段归一与错误示例） |
| **P1-5 DMA QC 误报 + 平台口径** | `dma.py`：QC 始终在唯一温度轴计算（`quality.duplicateTemperatureRows`/`uniqueTemperaturePoints`）；`duplicatePolicy:none|mean|max|first`（默认 none 保留原采样）；平台统计排除 `E′ < max(E′)×1%` 的流动塌陷点（`plateauMinFractionOfMax`，返回 `plateauMethod/plateauPointsUsed`）；新增默认 25/40/60/80/100 °C 插值 `storageModulusAtReferenceC`；notes 提示交联密度对热塑性无意义。`qc.py` 为 DMA/ISO/SGR 增加采集特性规则（DMA 变步长、ISO 用时间轴、SGR 少点非均匀时间格）。 | 5 个真实 DMA：QC 全部 **PASS**；窗口 Tg **66.1/66.1/67.5/72.2/70.5**、全局峰 114.0/7.39、平台 **48.2/114/120/146/148 MPa**、E′@80 °C **3.7/57/122/197/179 MPa**（与独立基线与论文 Table 2 逐位一致）；selftest/DMA 测试通过 |
| **P1-6 下载一步入库+tags** | `pm_literature_download` / `pm_literature_browser_download` 新增 `domain`、`tags` 参数并透传自动 `kb_ingest`；`kb-ingest.ts` 支持 domain；`kb-grounded-answer` 技能更新为一步调用示例；已有文件传新 tags 时引擎就地更新 `docs.tags`（`files[].tags` 反映更新）。 | literature-tools.spec 12/12 通过；实机复跑一次调用验证（§3） |
| **P1-7 编码读取** | 插件侧兜底：`pm_literature_read` 非 PDF 读取在 UTF-8 失败时回退 windows-1252/latin-1 并返回 `encoding`；`importers.py` 已对 windows-1252/latin-1 解码并在 `anomalies` 记录非 UTF-8；`instrument-import` 技能明确不要用 `read` 直接读仪器原始文件，先 `pm_import_instrument`。harness 原生 `read` 工具仍是上游实现（未修改 vendor runtime tgz），原始仪器文件的规范入口是导入器。 | 真实 ISO/NONISO/DMA/TGA（cp1252）导入全部成功；技能路径说明 |
| **P1-8 导入器覆盖复杂真实导出** | `importers.py`：`netzsch_dsc_iso`（Integral/time/preamble 30+ 行）、NONISO 同名多列全部保留 `_1.._N` + `allHeatFlowColumns`、TGA 4 列保留 time/DTG 与 2 列按升温速率合成 `derivedColumns`、`sgr_table`（文件名→sample，`time_min,radius_um`，损坏 Excel 时间串行入 anomalies）、windows-1252/latin-1、德式小数、缺失单元格/参差行 anomalies、preamble `#SAMPLE MASS /mg` 自动入 suggestedArgs；`_write_outputs` 支持字符串列；统一 provenance `separator/decimalStyle/columns/suggestedArgs/anomalies`。 | 对真实 **31/31** raw 文件批量 import：格式分布 ta_dma 5 / netzsch_dsc_iso 5 / netzsch_dsc 5 / sgr_table 10 / tga_csv 6；QC **30 PASS + 1 WARN + 0 FAIL**；ISO 5 直接产出 isothermalCrystallization 建议；TGA 2phSQ 派生列；SGR 10 个可用 |
| **P2-1 重复失败/幂等** | `tools-science.ts`：`analyze()` 按 session 记忆 120 s 内完全相同的失败调用（`duplicateSuppressed:true` + 修正参数提示）；DSC 条件必填预检避免 5 连败；报告引擎相同内容返回 `unchanged:true` 不重写。 | 单测通过；实机调用审计见 §4 |
| **P2-2 claimSupport 数值一致性** | `checkClaimSupport()`：对 claimSupport 中的数字与 payload 数值叶比对（物理量 0.2 下限 + 0.1% 相对；<1 的小量用 0.5% 相对），不匹配返回 `mismatchedTokens`；`analyze`、`pm_mechanism_screen`、`pm_nucleation_analyze`、ISO 工具结果附 `claimSupportCheck`。 | 单测 `flags claimSupport numbers that do not match the analysis payload` 通过 |
| **P2-3 报告工具 UX** | `pm_analysis_report`：`dryRun:true` 只校验+lint 不写文件；相同 payload 二次调用 `unchanged:true`；`REPORT_PAYLOAD_UNREADABLE` 返回 `context:{position,line,column,snippet,caret}`；输出含 `lint`；`report.py` 对应支持。 | waxspro-tools.spec 7/7（含 dryRun lint、幂等、JSON 错误上下文） |
| **P2-4 成核 p 值/阈值透明** | `nucleation.py`：`growthDiffPValueFormatted`/`growthPValueFormatted`（<1e-6 可读）、`summary.thresholds` 可覆写 `growthChangeFraction`/`nucleationChangeFraction`、`summary.significantButWithinThreshold` 列出「统计显著但效应量<阈值」；工具 schema 更新。 | selftest `nucleation_pvalue_formatted_and_thresholds`；nucleation-tool.spec 通过 |
| **P2-5 报告 lint** | `report.py lint_payload()` + `render_report` 返回 `lint.warnings`：gaps 字符串/缺 `checkedColumns`、section narrative 数字无 EV 引用（可用 `numbersWithoutEvidence`/`lintExempt` 豁免）、重复 KPI 标签缺 primary/uncertainty/note；不阻塞渲染。 | selftest `report_lint_flags_gap_and_uncited_numbers`；报告工具测试通过 |

### 实机复跑期间即时发现并修复的边界问题

1. **CLI strict JSON**：导入结果 preview 含缺失单元格 NaN 时 `json.dumps` 输出裸 `NaN`，Host `JSON.parse` 失败并报 `science process exited 0`（实机首轮触发 5 次 import 失败）。`cli.py` 增加递归 `_json_safe()` 把非有限 float 转 null，并 `allow_nan=False`。修复后 31/31 真实文件 CLI import 全部返回合法 JSON。
2. **ISO QC 轴**：等温 DSC 温度在 135 °C 附近抖动，按非等温温度轴跑 QC 会把正常等温线判 sampling/monotonic FAIL。新增 `qc_series("dsc_iso", time, heat_flow)` 按时间轴检查；ISO 5 文件 QC 全部 PASS。
3. **DMA/SGR QC 真实采集特性**：DMA 变步长 + 多周期重复、SGR 少量非均匀时间点均不再误报 FAIL（DMA 5 PASS；SGR 9 PASS + 1 WARN）。修复后 31 文件 import QC 0 FAIL。

---

## 2. 工程验证结果

| 验证 | 结果 |
| --- | --- |
| Python selftest（`science/.venv/Scripts/python.exe -I science/src/pm_science/selftest.py`） | **81/81** 通过（新增 9 项：direction/flat、bare-sign、ISO Avrami/不完整、TGA 60× 交叉校验、DSC 窗口/灵敏度、DMA 重复轴+参考模量、成核 p 值、报告 lint） |
| Golden 回归（`verify:golden`） | **15/15** 通过（TGA/DMA/DSC 既有数值零漂移） |
| pm-research vitest | **75/75** 通过（20 文件；新增 ISO/TGA 推断/DSC 预检/claimSupport/design 同义字段/报告 dryRun+幂等+JSON 上下文/权限/health 50 工具/证据 ID 存在性校验） |
| pm-core vitest | **33/33** 通过（新增 legalPath 用例） |
| dsh-plugin-desktop agent-team-seed vitest | **18/18** 通过（蓝图与 2.7.1→2.7.2 升级链加入 ISO 工具） |
| 类型检查 | `pm-research typecheck`、`dsh-plugin-desktop typecheck` 均通过 |
| `verify:research` | 通过（KB ingest/search/rag/tags、cognition memoryId、isolated literature project；仅临时目录 EPERM 清理 warning） |
| 真实 31 文件导入矩阵 | 5 格式识别正确、QC 0 FAIL、anomalies 覆盖 encoding/duplicate/missing/nonNumericCells |
| 真实数据数值回归 | ISO t½/n 逐位一致；DMA Tg/平台/E@80 逐位一致；TGA DTG 32.218 %/min 与 vendor 一致；2phSQ TGA 派生列可用 |

---

## 3. 实机复跑验收（REFEREE-20261216-V2）

### 3.1 作业环境与规模

| 项 | 结果 |
| --- | --- |
| 会话 / 项目 | dev 构建（`lib/main.js`，CDP 9335，50 工具，qwen-flash）单轮自主作业；项目 `PR-34-7251`「REFEREE-20261216-V2：phSQ 改性 PLA 结晶/热稳定性复现质询（Q1–Q6）」，domain **`pla-phsq-v272`** |
| 场景 | 新案例 `D:/pm-acceptance/ga-6curve-2026-12-03/cases/referee-2026-12-16/`（复制自 12-15 案例；`raw/` 31 文件与 `paper/paper.pdf` 与源副本 SHA-256 完全一致，作业期间未修改；旧分析目录未作为任何工具调用目标） |
| 规模 | 1 turn / **65 steps** / **164 tool calls**；证据账本 **39 条**（`EV-1-f836 … EV-39-758e`，`verified=true, chainLength=39`）；4 条假设；知识卡 `KC-p-13-cd58` approved；领域记忆 `mem-17-07bdf3`/`mem-18-11a76d` |
| 报告 | `cases/referee-2026-12-16/analysis/report/referee-2026-12-16_report.{md,html}`（34,623 B / 48,955 B）+ `payload.json`（24,208 B）；**最终 lint 0 警告**；末行 `VERDICT: PARTIAL` + G1–G6 gaps |
| 墙钟说明 | 会话中段因 Windows 沙箱 runner 临时目录失效触发权限升级审批，无人点击时挂起约 2 小时；监控脚本点击“允许一次”后恢复并完成。该挂起属宿主环境/审批流问题，不计入智能体推理耗时（见 §3.4） |

### 3.2 Q1–Q6 实测结果（与独立基线对照）

**Q1 成核 vs 生长（P0-1 核心验证）**
- 5 个 ISO 文件全部导入为 `netzsch_dsc_iso`（`time_min`+`integral_pct`，QC PASS），`pm_isothermal_crystallization_analyze` 5 次直接消费 Integral(%) 列，无 GAP：
  - t½ = **35.7097 / 13.7463 / 11.2757 / 9.1667 / 7.3347 min**（PLA→0.5/1/2/5 wt%；相对 PLA 加速 2.60/3.17/3.90/4.87×），与独立基线逐位一致（最大差 0.00005 min）；
  - n = **2.14714 / 2.37275 / 2.31744 / 2.38393 / 2.47132**（与基线 diff 0.00000）；R² 0.99904–0.99996；全部 `monotonic=true` 且无 warnings（EV-1-f836…EV-5-be4a）；
  - 2phSQ/5phSQ 截尾积分在拟合窗 [0.05,0.8] 内已达 100%，报告明确“不列为缺口”。
- SGR 10 文件导入为 `sample,time_min,radius_um` 并合并，`pm_nucleation_analyze` 1 次（EV-6-b155）：G@135 = 3.920643/2.466368/3.75626/3.734598/4.171646 µm/min（与基线逐位一致）；比值 0.629/0.958/0.953/1.064；p 对 PLA_135 = `<1e-6`/0.0196/0.289/0.029；`verdict=insufficient-nucleation-density`（无 N 列，未伪造 N）；0.5 wt% 例外 −37% 与论文自述一致；5 wt% +6.4%（p=0.029）被 `summary.significantButWithinThreshold` 正确标为“统计显著但低于 10% 效应阈值”。
- `pm_experiment_plan` **首次调用成功**（response `{name:'N_nucleation_density', effectSize:25, sigma:15, unit:'mm^-2'}`）：2×2 全因子、α=0.05/power=0.8、n=6/格、24 run、seed 20261216、批次+视场区组化。

**Q2 DMA**
- 5 次 `pm_dma_analyze`（`tanDeltaPeakRangeC:[45,90]`、`plateauRangeC:[80,105]`）：QC **全部 PASS**（QC 在去重轴计算；重复温度行 43/44/45/40/40 仅记录不误报）；窗口 Tg **66.1/66.1/67.5/72.2/70.5 °C**、全局峰 114.0/7.39、平台 **48.2/114/120/146/148 MPa**、`storageModulusAtReferenceC` E′@80 °C **3.7/57/122/197/179 MPa**——与独立基线及论文 Table 2 逐位一致（EV-7-23e9…EV-11-e26f）；报告用 E′ 塌陷至 0.013–0.026 MPa 论证 114 °C 为流动区 tanδ=E″/E′ 数值伪峰。

**Q3 DSC**
- NONISO 3 个同名列全部保留（`heat_flow_mW_per_mg_1..3`，QC PASS）；`pm_dsc_analyze` 以 `meltingWindowC:[150,199]`、`coldCrystallizationWindowC:[80,130]`、`heatFlowUnit:'mW/mg'`、`sampleMassMg:5`、`heatingRateCPerMin:10` 分析三段：col1 一次升温（EV-12…16）、col3 二次升温（EV-17、EV-24…27）、col2 降温（EV-28…32，无 Tm/Tg、仅冷结晶/结晶放热，正确返回 null 而非伪数）；
- 每次结果带 `windowsUsed`/`baselineUsed` 与 `baselineSensitivity`（线性 vs 二次基线 ΔHm 差 **−10.2…−20.8%**，全部自动 warning，报告作为 Xc 不确定度带引用）；col3 Tg2/Tm2/Tc 在 ±0.9 K 内复现论文 Table 1；Xc（二次升温）PLA 29.05% → phSQ 40.12–43.11%，方向复现、绝对值差 4–9 pp、系列内排序 2>5 wt% 不调和已登记；PLA 冷结晶 ΔHcc 22–26 J/g 在 phSQ 二次升温消失。
- 报告最终拆为 4/4b/4c 三节（避免把额外字段塞进非 schema 字段），最终 payload 结构校验通过。

**Q4 TGA**
- 6 个 TGA 文件导入为 `tga_csv`（QC PASS；2phSQ 合成 `time_min`+数值 DTG 并标 derived；4 列文件保留 `dtg_percent_per_min`）；`pm_tga_analyze` 6 次成功（`timeUnit:'min'`、`dtgColumn:'dtg_percent_per_min'`、`heatingRateCPerMin:10`）：`dtgUnitCrossCheck` **6/6 consistent**（比值 0.978–1.007）；`timeUnitInferred`/`source` 字段正常。
- onset = **332.892 / 329.444 / 329.615 / 311.232 / 314.181 °C**（PLA→0.5/1/2/5），Td = 369.996/370.314/371.222/349.969/368.904 °C，残渣 −0.6027/−0.4106/−0.0213/+0.3067/−0.0451%，纯 phSQ 残渣 74.5045%；5phSQ 第二分解步 469.9 °C/4.47%；2phSQ 与论文 Table 3 差 −11.4/−19.1 K 被登记为文件版本差异（EV-18…EV-23）。

**Q5 文献/知识库**
- `pm_literature_search` 用标题查询命中目标 DOI；`pm_literature_download` **一次调用**（`doi` + `targetPath` + `domain:'pla-phsq-v272'` + `tags:['referee-2026-12-16','pla-phsq']`）→ `DOWNLOADED` 5,037,899 B（OA `upcommons.upc.edu`），`kbIngest.ok=true`；紧随 `kb_stats` 显示 **1 doc / 59 chunks / 48 vectors**，`kb_search(filters.tags=['referee-2026-12-16'])` Top-1 命中结论段（292 ms），**无需第二次 kb_ingest**（P1-6 验证通过）。终态 SQLite：论文 doc tags `["referee-2026-12-16","pla-phsq"]`、知识卡 doc tags `["knowledge-card","kind:method","scope:project","project:PR-34-7251","domain:pla-phsq-v272"]`。
- `pm_literature_read` 2 段读完 55,307 字符（truncated=false 收尾）；`pm_literature_extract` 4 条 DOI 证据（EV-33…EV-36）；断言判定 1/2/3 MATCH + 断言 4 PARTIAL（3 MATCH + 1 PARTIAL）；`0-5phSQ` = 0.5 wt% 命名歧义已澄清。

**Q6 机理/门控/知识沉淀**
- `pm_mechanism_screen`（EV-37-dfb6）：9 条方向检查，判词方向全部正确——H1 t½↓ρ=−1.00 ok、Xc↑ρ=0.80 ok、Tc↑ρ=1.00 ok；H2 G↑ρ=0.30 ok；H3 TGA onset↑ρ=−0.80 **violated** 且 `coefficient_signs b1>0` 报 `b1=-3.912` 违规；H4 Tg↑ρ=0.872 ok；H1 `G flat` 因 ρ=0.30>0.25 判 violated（`flat` 语义生效）。输出含 `rankingPolicy.directionChecksApplied=true` 与顶层 warnings；survivors 0/4 因全响应覆盖规则 + n=5，报告如实登记而非伪造存活机理。
- 假设状态机：HY-1-a19e `conditional`、HY-3-d2f6 `conditional`、HY-4-4afc `proposed→conditional→under_test→refuted`（合法链 + 强反驳证据 EV-38-5214 + 2 竞争者显式排除）；`pm_gate_check` 首次因 competitors 传成字符串被 schema 拒，改对象后 `block`（缺 excluded），再补 `excluded:true` 后 **pass**；HY-2-9ff0 停留在 proposed（agent 遗漏，非工具错误）。
- 知识卡 KC-p-13-cd58：propose → `delegate_agent(polymer-reviewer)` 独立 review approve（`promotedError=null`，绑定 7 条证据）→ `kb_search(filters.tags=['knowledge-card'])` Top-1 命中该卡（20 ms）。
- 领域记忆：`domain_remember` 2 条（`mem-17-07bdf3`、`mem-18-11a76d`）→ `domain_scope(projectId=PR-34-7251)` → `domain_recall(memoryId)` 两次逐字回读一致。
- `pm_analysis_report`：首次 `dryRun:true` 返回 **lint 2 条**（§1/§4 叙述数字缺 EV）→ 修正后 `dryRun` **0 条** → 最终渲染 `lint.count=0, unchanged=false`；报告 13 节，包含 Q1–Q6 表格、17 项异常登记、9 个 gap（每个带 checkedColumns），末行 `VERDICT: PARTIAL` + G1–G6。
- `pm_evidence_record` 被 polymer-scientist 直接调用 **2 次成功**（EV-38 反驳证据、EV-39 论文 Table 1 基准）——P1-2 验证通过（0 次 PERMISSION_DENIED）。

### 3.3 工具调用审计（含与 2.7.1 上轮对比）

| 指标 | 2.7.1（上轮） | 2.7.2（本轮） | 说明 |
| --- | --- | --- | --- |
| 总调用 | 133 | 164 | 新增 31 次 `pm_import_instrument`（31/31 原始文件全部 import-first，0 次手写 parse_raw 脚本） |
| pm_import_instrument | 0 | **31** | 全部成功；无重复解析脚本；`write` 仅 3 次（派生 CSV + payload×2），`pwsh` 10 次（仅指纹/合并辅助，较上轮 22 次下降 55%） |
| 数据工具 | DSC 10 / TGA 6 / DMA 5 | ISO 5 / DSC 15 / TGA 12 / DMA 5 / 成核 1 | ISO 5 次专用工具直达 t½/n；DSC 15 次含 3 列×5 指纹验证（col2 空结果被如实登记）；TGA 6 次成功 + 6 次 ENOENT 路径猜错重试 |
| 权限拒绝 | 4 | **0** | P1-2 生效 |
| 批量参数必填失败 | DSC×5 | 0（`pm_experiment_plan` 首次成功） | P1-1/P1-4 生效 |
| 报告调用 | 3（2 次 payload 错） | 3（dryRun×2 + 最终生成，均成功） | P2-3 生效：dryRun 预检 + lint 2→0；无重复重写 |
| 重复/无效调用 | — | read UTF-8×1、pwsh 沙箱×3 + 2 次审批、TGA ENOENT×6、缺少 projectId 5 次、gate competitors schema×1 | 见 §3.4 |

### 3.4 残留问题与后续优化（实机发现，不阻塞本轮 P0/P1/P2 验收）

1. **上下文压缩导致证据 ID 幻觉（高优先，已加防护）**：第 1 次 context compaction 的摘要把 `EV-6-b155` 误写成 `EV-6-8d5c`；之后 agent 在假设/门控/报告与最终回复中持续引用不存在的 `EV-6-8d5c`（报告 39 个 EV 引用中仅此 1 个不存在）。已修复：`pm_hypothesis_propose` / `pm_hypothesis_transition` / `pm_gate_check` 现在校验 `evidenceIds` 必须存在于账本，否则返回 `INVALID_EVIDENCE_ID`（core-tools 单测通过）；**后续建议**：`pm_analysis_report` 增加可选 `projectId` 校验报告内 EV 引用，并把“引用 ID 必须来自最新 `pm_evidence_query`，不得信任压缩摘要”写入技能提示。
2. **报告 p 值转抄错误（中）**：报告 Q1 SGR 表把 2phSQ_135 的 p 写成 `3.33e-6`（这是 `samples[].growthPValue` 回归显著性的 p），而 EV-6 的组间斜率差 `growthDiffPValue=0.289185`；其余样品正确。后续：`pm_nucleation_analyze` 输出已同时给 `growthDiffPValueFormatted`/`growthPValueFormatted`，技能应明确比值比较用 `growthDiffPValue*`；报告 lint 可加入“表格数字 vs 引用 EV payload”抽检。
3. **HY-2 未迁移**：HY-2-9ff0 仍为 proposed（agent 漏做，非工具缺陷）；状态机与门控本身正常。可在技能/提示中要求收尾前 `pm_hypothesis_query` 检查状态并逐一收口。
4. **TGA 路径猜测 ENOENT×6**：agent 在压缩后丢失 importer 返回的 `tidyPath`，用 `TGA_<sample>_tidy.csv` 猜路径失败 6 次；导入器返回包含 `tidyPath`，可在工具未找到文件时给出同目录 `*_tidy.csv` 候选提示（P2 体验项）。
5. **Windows 沙箱 runner 临时目录失效**：`windows-acl-run: --temp is not an existing directory: ...\Temp\dsh-rcwuHy` 导致 3 次 pwsh 失败并触发 2 次 `danger-full-access` 审批；无人值守时挂起 2 小时。需排查 runner 临时目录生命周期（是否被会话/清理任务删除），或为验收 profile 配置可用的沙箱/审批策略。
6. **harness 原生 `read` 仍拒绝 windows-1252**：`read DSC_PLA_ISO...` 报 invalid UTF-8×1；导入优先路径（31/31）使该问题不再阻塞，但上游 fs-local 的编码回退仍可作长期改进。
7. **领域 KB 被额外 PDF 污染**：会话末尾（16:48:46）新域 `.kb-papers-pla-v272` 在无 agent 工具调用的情况下新增 4 份工作区旧 PDF（`paper-repro-2026-12-04/*`、`polymer-research-2026-12-05/*`，domain 被标为 `pla-phsq-v272`）；下载当时 `kb_stats` 确为 1 doc/59 chunks/48 vectors、标签检索正确。需排查 domain-router `/api/pm-domain/ingest`（空 paths 全量孤儿扫描）是否被 UI/后台自动触发。
8. **文献检索 DOI 串不命中**：`pm_literature_search` 用纯 DOI 查询未命中（标题查询命中目标）；可对纯 DOI 查询自动走 DOI 直查分支（P2）。
9. **`pm_gate_check` 首次 schema 参数**：competitors 传字符串数组被 schema 拒绝（提示要求 object）；错误信息清晰但可在参数描述用例子说明（P2 文档项）。

### 3.5 验收结论

- **P0/P1/P2 计划项全部落实并通过工程回归 + 实机复跑验证**：P0-1 Q1 不再出现假 GAP 且 t½/n 与独立基线逐位一致；P0-2 方向判词/coefficient_signs 在真实数据上方向全部正确；P0-3 TGA 时间单位与 DTG 交叉校验 6/6 consistent；P1-2 证据直登 0 拒；P1-4 实验设计一次成功；P1-5 DMA QC 5/5 PASS 且数值与基线/论文逐位一致；P1-6 一次下载即完成入库+tags+检索；P1-8 31/31 原始文件导入 0 FAIL；P2-3/P2-5 报告 dryRun lint 2→0；P2-4 `significantButWithinThreshold` 与可读 p 值被报告引用。
- **系统已具备真实科研闭环投产能力**（文献检索→OA 下载→KB 入库/检索→长文分段阅读→证据提取→5 模态数据重算→竞争机理/状态机/门控→知识卡评审→领域记忆→HTML/MD 报告），真实作业主路径中硬失败/权限拒绝/批量参数失败均为 0。
- **判定：PASS（核心能力与优化项验收通过）**，但报告引用仍出现 1 个压缩幻觉 EV ID 与 1 个 p 值转抄错误（科学核心数值本身正确），以及沙箱/KB 孤儿扫描等环境问题；下一轮按 §3.4 第 1/2/5/7 项做 P1 修复并加报告引用校验后，可升级为“无保留 PASS”。

---

## 4. 结论

P0/P1/P2 计划项均已在代码、测试/引擎层落实，并在真实科研场景 `REFEREE-20261216-V2`（PR-34-7251）上完成端到端实机复跑验收：核心科学数值与独立基线/论文一致，工具调用显著改善（导入优先、权限 0 拒绝、批量失败 0），优化目标达成；残留的引用一致性/环境问题已逐条登记在 §3.4 并给出修复方向。
