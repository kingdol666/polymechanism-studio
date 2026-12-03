# 验收：2.6.0 GA（表征套件 + 仪器导入 / QC / 快速通道 + 发布）

日期：2026-12-03
版本：2.6.0（GA）
前置：[2026-11-30-characterization-suite-2.6.md](2026-11-30-characterization-suite-2.6.md)

## 1. 范围与工具面

在 2.6 开发树（DSC/拉伸/流变/SAXS-pro 四个分析器）之上，本轮补齐 GA 门槛：

| 门槛 | 实现 | 工具 |
| --- | --- | --- |
| P0-1 DSC 冷结晶自适应窗 | 峰高分数降到 0.8%，以残差导数 MAD 为噪声地板，单侧跨度上限 60 °C；弦基线保持（宽肩基线在漂移扫描上会过减） | `pm_dsc_analyze` |
| P0-2 报告契约 | `REPORT_PAYLOAD_SCHEMA` + 最小可运行示例写进工具描述；校验失败返回 `REPORT_PAYLOAD_INVALID` + problems/schema/example；Python 侧同步扩展校验 | `pm_analysis_report` |
| P0-3 流变真实数据 | 藻酸盐应变扫描（论文 plateau/tanδ/LVER）+ xanthan 频率/应变扫描（原始 CSV） | `pm_rheology_analyze` |
| P1-5 仪器导入 | Netzsch/TA DSC、Zwick/Instron 拉伸、流变/FTIR/SAXS CSV；tidy CSV + provenance（SHA-256/编码/分隔符/列映射/单位/换算） | `pm_import_instrument` |
| P1-6 QC 自动门 | 采样/间隙/重复/单调/单位范围/SNR/基线漂移/削顶/正模量；分析器内嵌 + 独立报告入证据 | `pm_data_qc` |
| P1-7 快速通道 | manifest 一次批量分析，标量摘要 + 完整结果落盘 + 自动 HTML/MD；单条失败隔离 | `pm_fastpath` |
| P1-8 金标准回归 | 10 条固定阈值用例（DSC 3 / 拉伸 3 / WAXS 2 / 流变 2），`verify:golden` 可离线跑 | `run_golden.py` |

工具面 37 → **44**（+4 分析器、+import、+QC、+fastpath）。新增技能：`dsc-analysis`、`tensile-analysis`、`rheology-analysis`、`instrument-import`、`fastpath-6curve`。DSC 新增 `heatFlowUnit`（mW / mW/mg / W/g），不静默换单位；Zwick/Instron 力/位移导出强制要求 `gaugeLengthMm` 与 `areaMm2`。

## 2. 引擎自检

`python -I src/pm_science/selftest.py` → **52/52 通过**。新增/覆盖：

- DSC：Tg/Tm/ΔHm/Xc 真值回收、冷结晶扣除、宽冷结晶峰（σ=6 °C）窗口、mW/mg 与 W/g 单位等价。
- 拉伸：模量/屈服/UTS/断裂/韧性；流变：Cross/交点/LVE/WLF；SAXS-pro：层状峰/Scherrod/Porod。
- QC：干净曲线 PASS、乱序+NaN 命中 monotonic/finite、错误单位命中 range。
- 导入：Netzsch（德式小数/多段）、Zwick（cp1250/波兰表头/`;`）、TA（W/g）、Instron（mm/N）、SAXS（Å⁻¹→nm⁻¹）。
- 报告：payload 校验命中 `sections`/`table.rows`/`points`。
- 快速通道：3 曲线批处理 + 自动报告 + 单条失败隔离 + **manifest 内 `curves[].path` 的 `../` 逃逸被拒**。

## 3. DSC：Cellulose 2025 全表回归（DOI 10.1007/s10570-025-06798-z）

数据：Zenodo [18979413](https://zenodo.org/records/18979413)（CC-BY-4.0），22 个加热-2 样本；另取 FN 子集 10 条做留出复核（与全表有重叠，合计 32 条样本级记录，已如实标注）。

| 量 | n | 中位绝对偏差 | 最大绝对偏差 |
| --- | --- | --- | --- |
| Tg | 21 | **1.13 °C** | 2.37 °C |
| Tcc | 19 | **0.53 °C** | 1.93 °C |
| Tm | 22 | **1.43 °C** | 1.73 °C |
| Xc | 22 | **1.86 pp** | 4.32 pp |

- 32 条记录合计 Xc 中位 **1.9 pp**（FN 子集 1.98 / max 3.49），达到 GA 门槛“32 样本 Xc 中位 ≤2 pp”。
- 改动前 Xc 中位 2.93 / max 6.34。新旧方法在 22 样本上都有正负偏差（新方法 signed mean −0.22），不是单侧凑数。
- 升温列映射仍为 **h2 ↔ 加热-2**（交叉配对 Xc 5.45–18.75 pp），论文 2PN-cr 的 TCC2=59.1 为重复 TG2 的笔误，按缺失处理。
- **已知边界**：第一次升温（h1）Xc 中位 4.57 pp，未纳入回归；h1 含热历史/退火晶体，论文 XC1 与工具口径不同。Xc 最差样本 20PN_CR −4.32 pp（宽冷结晶 + 20% 填料）。

## 4. 拉伸：110 根 Zwick 曲线

| 锚点 | 论文 | 工具 | 判定 |
| --- | --- | --- | --- |
| 10 wt% AM UTS（PN/FN 均值） | ≥45 MPa | **46.5 MPa** | ✓ |
| 20 wt% 退火 PN | 22 MPa | **22.7 MPa** | ✓ |
| 20 wt% 退火 FN | 17 MPa | **17.0 MPa** | ✓ |
| 退火降幅 1 wt%（PN / FN） | 5–10 MPa | −5.0 / −10.7 MPa | ✓（FN 略超 10） |
| 退火降幅 2 wt%（PN / FN） | — | −8.2 / −11.7 MPa | ✓ |

模量窗已修复为最小 0.2 % 应变；UTS/断裂/韧性不受影响。单根 20PN_CR 可到 34 MPa（论文 22.7 为 5 根均值），报告中区分口径。

## 5. 流变：开放 G′/G″ 真实数据

### 5.1 藻酸盐应变扫描（数值锚点）

- 数据：Zenodo [19230556](https://zenodo.org/records/19230556)，3 个未灭菌样，CC-BY-4.0。
- 论文：Gels 2026, 12(6), 478（DOI 10.3390/gels12060478）；plateau G′ = 14.1 ± 2.3 kPa，LVER 0.15 ± 0.06 %，tan δ = 0.30 ± 0.06。

| 量 | 论文 | 工具（3 样均值 ± SD） | 判定 |
| --- | --- | --- | --- |
| plateau G′ | 14.1 ± 2.3 kPa | **13.25 ± 1.45 kPa** | ✓ 在论文散度内 |
| tan δ（低应变） | 0.30 ± 0.06 | **0.303 ± 0.058** | ✓ |
| LVER | 0.15 ± 0.06 % | 0.044 ± 0.021 % | 边界：判据不同（工具用 G′<0.95×plateau 的首点；论文判据未公开） |

### 5.2 Xanthan 频率/应变扫描（原始曲线 + 采集参数核对）

- 数据：Mendeley [10.17632/ntgfb38k69.3](https://doi.org/10.17632/ntgfb38k69.3)，CC-BY-4.0；`NaCl_0_XG` 频率扫描 31 点、0.01–10 Hz（与论文采集参数一致）。
- 工具（Hz 已 ×2π 转 rad/s，QC PASS）：1 Hz 处 G′ = **0.339 Pa**、G″ = **0.298 Pa**；G′=G″ 交点 **0.225 Hz**；终端斜率 0.81 / 0.55；Cross η0 = 0.69 Pa·s。
- 论文（Data in Brief 2023, 108865）只报告采集参数，未给可提取的 G′/G″ 数值，因此以上为**数据派生值**，不作为论文数值对照；交点/斜率/模量量级由数据本身复核。

## 6. 仪器导入：真实导出对比

- Netzsch `DSC_PLA_AM.txt`（Latin-1、制表符、`1,23` 小数、4 列多段扫描）→ 导入建议取最后一列（二次升温）、单位 mW/mg；分析结果与旧手写解析器**逐值一致**（Tg 60.926 / Tcc 96.926 / Tm 176.926 / Xc 31.501）。
- Zwick `TT_PLA_AM_1.txt`（cp1250、波兰表头、`;` 分隔）→ gauge 70 mm、area 40 mm²；E 2505.4 MPa、UTS 62.85 MPa、εb 4.30 %，与旧解析器一致（差异仅 CSV 10 位有效数字）。
- 导入器不猜截面；不给 gauge/area 直接报错。热流单位原样写入 provenance，由 `heatFlowUnit` 显式传入分析器。
- 合成格式测试 5 种全部通过（见 §2）。

## 7. QC 自动门

检查项：有效点数、NaN/Inf、采样步长（流变按 log10 步长）、间隙、重复点、方向、单位合理范围、SNR（二阶差分估噪，避免把斜率当噪声）、基线漂移、削顶、正模量。状态 PASS/WARN/FAIL，逐项给阈值与说明。

- 四个分析器（DSC/拉伸/流变/SAXS-pro）在结果里内嵌 `qc`，随证据归档。
- `pm_data_qc` 独立出报告并登记证据；审查者 preset 也可调用。
- 真实数据校准：流变 log 扫描不再误判 sampled CV；拉伸屈服平台不再误报削顶；xanthan 的 1 个 G′=0 点 WARN 而非 FAIL（分析器会剔除）。

## 8. 快速通道

- `pm_fastpath` 读 manifest（dsc/tensile/rheology/waxs/ftir/saxs/saxs_pro），一次调用返回标量 metrics + QC + `curves/<id>.json` 路径 + 源文件 SHA-256；大数组不回流上下文。manifest 的曲线路径与输出目录都围栏在工作区内（`workspace_root`，已加自检拒绝 `../` 逃逸）。
- 自动报告：KPI 卡片 + 每曲线表/图（图下采样 ≤160 点）+ 失败曲线表；标题/名称可配。
- 单条失败 → `status=PARTIAL`，其余曲线照常产出。
- 自检：3 曲线批处理 + 自动 HTML/MD + 失败隔离通过。
- **实机会话**：见 §10。

## 9. 金标准回归

`verify:golden`（`science/tests/golden/run_golden.py`）→ **10/10 通过**：

| 技术 | 用例 | 真实论文/数据 | 固定阈值 |
| --- | --- | --- | --- |
| DSC | 3 | Cellulose 2025 | Tg/Tcc/Tm ±2 °C；Xc ±2.5 pp |
| 拉伸 | 3 | Cellulose 2025 | E ±8 %；UTS ±2 MPa；εb ±0.2 pp |
| WAXS | 2 | 指甲 XRD（Zenodo 22100448） | Xc ±0.012；峰位 ±0.15°；R² ±0.03 |
| 流变 | 2 | 藻酸盐（Zenodo 19230556）、xanthan（Mendeley） | plateau ±400 Pa；LVE ±0.02 %；交点 ±5 %；斜率 ±0.1；η0 ±10 % |

**覆盖诚实说明**：每技术 ≥3 篇论文的 GA 目标**尚未达到**——DSC/拉伸/WAXS 各 1 篇，流变 2 个数据集，FTIR/SAXS 为 0（只有合成真值自检）。框架与阈值已固化，新增论文只需加 tidy CSV + manifest 条目，不改代码。`SOURCES.md` 记录来源与许可。

## 10. 门禁与实机复验

### 10.1 门禁

- `typecheck`（pm-research + dsh-plugin-desktop）EXIT=0。
- `pm-research` 57/57（实时 OpenAlex 检索遇 429，按外部限流跳过并打印 SKIP；不是产品通过）。
- `dsh-plugin-desktop` 全量：**1905 passed / 29 failed / 24 skipped**；29 项与既有平台基线完全一致（Linux artifact/AppImage、module-resolution、client-environment 等 Windows 环境失败），本轮新增测试全部在通过集内。
- `agent-team-seed` + `package` 64/64；`verify:profile`、`verify:loader`、`verify:research`、`verify:agent-team` EXIT=0；引擎 selftest 52/52；金标准 10/10。

### 10.2 六曲线实机会话（完整多任务）

- 工作区：`D:/pm-acceptance/ga-6curve-2026-12-03`；项目「GA 六曲线实机复验（PLA）」；1 轮 19 步 / 5 分 42 秒 / **1.8M tok**（缓存命中 93%）。
- 导入：Netzsch DSC 501 行、mW/mg、QC PASS；Zwick 拉伸 2074 行、QC WARN（步长 CV 0.42、3 处非单调、5 个负应变点保留）。
- 结果：DSC AM Tg 60.93 / Tcc 96.93 / Tm 176.93 °C / Xc 31.50%；CR 54.93 / 93.43 / 170.93 °C / Xc 38.94%（总质量；论文 PLA 基 53.0 → 总质量 42.4，−3.5 pp），特征温度与论文偏差 ≤1.6 °C。拉伸 AM E 2505 / UTS 62.85 / εb 4.30%；CR E 2636 / UTS 34.05 / εb 1.84%。WAXS 经向 Xc 16.14% / 峰 20.815°；纬向 15.31% / 20.898°。
- 证据：EV-1-b7d0（fastpath 汇总），共 3 条；6/6 曲线 OK，QC 3 PASS / 3 WARN / 0 FAIL。
- 产物：`imported/*_import.json + *_tidy.csv`、`reports/fastpath/fastpath-summary.json + six-curve-report.html/md`、`reports/custom/ga-6curve-review.html/md + payload.json`。
- 会话 tail 存 `session-final-text.txt`；截图因窗口隐藏导致 `Page.captureScreenshot` 超时（Chromium 暂停渲染，已知环境限制），未取得截图。

### 10.3 快速通道 Lean 会话（单独计时）

- 12 步 / 1.8 分钟 / **659K tok**；6/6 OK，3 PASS / 3 WARN / 0 FAIL；产物 `reports/fastpath-only/fastpath-summary.json` + `fastpath-only-report.html`。
- 工作区原先没有 PM 项目，`pm_fastpath` 的 `projectId` 为必填，agent 先建了最小项目 PR-22-48d2 才跑通（多出步骤）。
- **<500K token 未达成**：每轮工具/系统上下文约 55K，12 步即约 660K；fastpath 本身是秒级、总耗时 1.8 分钟（<10 分钟达成）。后续优化方向：精简 preset 工具面或提供不经 LLM 的本地脚本入口；本轮不把该门槛标为通过。

### 10.4 发布与本机更新

- 安装包：`PolyMechanism-Studio-2.6.0-x64-Setup.exe`，**384,561,486 B**，SHA-256 `bf1bb0e13cc496c95a66d8afae1b2d3ae14d073ff33b90f7f82054a13f43b89a`。
- Release：<https://github.com/kingdol666/polymechanism-studio/releases/tag/v2.6.0>；tag 指向 `04e55a562f`。
- 最终 `verify:profile` / `verify:loader` 在本安装包对应的 win-unpacked 上 EXIT=0；包内 `workspaceRoot` 围栏与 2.6.0 版本已核对。
- 2.5.4→2.6.0 应用内更新 E2E **通过**：安装版 2.5.4 手动检查 → 对话框「PolyMechanism Studio 2.6.0 已可用」→「下载」→ 缓存 `.partial` 中转（无保存对话框）→ 完成后「重启并安装」→ NSIS 静默 → 安装目录 exe FileVersion **2.6.0**。
  - 下载文件 `PolyMechanism-Studio-2.6.0-windows.exe` 384,561,486 B，与 Release asset 的 `sha256:bf1bb0e1…f43b89a` 一致。
  - 缓存静默清理：`%APPDATA%/PolyMechanism Studio/updates` 安装后只剩 `state.json`（安装包与 `pending-installer.json` 已删）。
  - 安装版复核：页面 URL `dsh-desktop-version=2.6.0`；`/pm/health` 返回 **44 个工具**，含 `pm_import_instrument` / `pm_data_qc` / `pm_fastpath`；截图 `D:/pm-acceptance/ga-6curve-2026-12-03/installed-2.6.0.png`。
  - 说明：安装器自动重启的实例未带 CDP 参数，验证时关闭后以 `--remote-debugging-port=9335` 重新启动；不影响安装结果。

## 11. 已知边界

- DSC Xc 最差 4.32 pp；h1 不纳入（4.57 pp）。基线仍是全局二次多项式 + 局部弦，宽肩/强漂移扫描仍可能误差 4 pp 量级。
- 流变 LVER 判据与论文不同（0.044 vs 0.15 %）；xanthan 无数值论文锚点；两者均需在报告中标注。
- 金标准覆盖不足（见 §9）；FTIR/SAXS 仍只有合成真值。
- 文献 E2E 的实时 OpenAlex 检索在共享出口 IP 上遇到 429，测试按“外部限流”跳过（不是通过）；`fetch_json_adaptive` 已加一次 1.5 s 退避重试，但限流持续时仍会返回错误。
- 全量 desktop vitest 既有 29 项平台遗留失败不受影响；本轮相关套件见 §10。
- Mimosa 扫描曾 ENOBUFS/误报；**未宣称安全审计通过**。

## 12. 结论

2.6.0 的 P0/P1 引擎与工具面已落地并发布：DSC 冷结晶窗达到 32 记录中位 ≤2 pp；报告契约可一次写对；流变有真实数据验收；导入/QC/快速通道/金标准均有离线自检与固定阈值；六曲线实机会话 6/6 通过。两项未达成需明确保留：**快速通道 <500K token**（实测 659K，瓶颈是每轮上下文而非批处理）、**金标准每技术 ≥3 篇论文**（DSC/拉伸/WAXS 各 1 篇、流变 2 个数据集、FTIR/SAXS 0）。流变 LVER 判据差异、DSC h1 边界、OpenAlex 429 也如实记录，不作为“完全达标”宣称。
