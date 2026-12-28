# 验收：2.7.1 智能体极限科研能力实机审计（审稿复现质询）

日期：2026-12-15（作业跨至 2026-12-16 01:49）
对象：PolyMechanism Studio 2.7.1 + UI 增强（dev 构建 `lib/main.js`，CDP 9335；qwen-flash 默认模型，49 工具）
任务：以「人类科学家最难的真实科研场景」——期刊 Major Revision 审稿复现质询（Q1–Q6）——做实机作业，逐条核对文献检索/下载/入库、KB 向量与 tags、领域记忆、数据处理、机理分析、工具调用，并独立核验数值与工作流。
数据：Barczewski et al., *J. Mater. Sci.* 2024, DOI 10.1007/s10853-024-10328-w（OA）；Zenodo 10.5281/zenodo.18939740（31 个 Netzsch/POM 原始导出）。
场景：`D:/pm-acceptance/ga-6curve-2026-12-03/cases/referee-2026-12-15/`（`REFEREE-LETTER.md` Q1–Q6、`NOTES.md`、`raw/` 31 文件、`paper/paper.pdf` 故意损坏 2,100,866 B）。
工作区：`D:/pm-acceptance/ga-6curve-2026-12-03`；domain `pla-phsq`，KB `.kb-papers-pla/kb.sqlite`。
独立基线：`.omc/real-demo/referee-baseline.json`（直接从 raw 计算，不经引擎、不经 agent）。
工具审计：`.omc/real-demo/referee-tool-audit.txt`（由 `analyze-session.py` 统计解码后的 session jsonl）。
配套优化计划：`docs/polymechanism/plans/2026-12-15-agent-capability-optimization-plan.md`。

---

## 1. 作业总览

| 维度 | 结果 |
| --- | --- |
| 会话 / 项目 | `PR-32-be79`「REFEREE 复现质询：phSQ 改性 PLA 的结晶动力学与热稳定性」 |
| 作业方式 | dev app 新建会话，qwen-flash，单轮自主完成 6 问（无人工干预） |
| 规模 | 1 turn / 52 steps / **133 次工具调用** / 活跃时间约 1 h 51 min（23:57→01:49） |
| 证据账本 | **33 条** EV-1…EV-33，`pm_evidence_verify` 哈希链 `verified=true, chainLength=33` |
| 竞争假设 | 4 条：HY-1-1395 `conditional`、HY-2-6c18 `refuted`、HY-3-58da `refuted`、HY-4-9d7d `conditional` |
| Scientific Gate | claim 级 `pass`；hypothesis 级先 `block`（缺 competitor 排除）后 `pass`（2 竞争者显式排除） |
| 知识卡 | KC-p-12-c394 `approved` → 落盘 `knowledge-cards/KC-p-12-c394-…txt`，`promotedError=null`，KB doc#10 可检索 |
| 记忆 | `domain_remember` ×2（mem-15-07a8e2、mem-16-2bf835）→ `domain_recall(memoryId)` 逐字回读一致；cognition facts 16 条 |
| 知识库 | 10 docs / 88 chunks / 77 vectors（BAAI/bge-small-zh-v1.5）；新论文 59 chunks / 48 vectors |
| 报告 | `cases/referee-2026-12-15/analysis/report/referee-2026-12-15_report.{md,html}` + `payload.json`；末行 `**VERDICT: PARTIAL**` + 8 项 gaps |
| 独立性 | 通过：工具调用未读取 `cases/pla-phsq-2.7/analysis*`、`analysis-qwen`、`analysis-271`（禁读路径仅出现在 prompt/compaction/NOTES 文本） |

最终结论：**系统能够独立跑完最难的端到端科研场景**（文献→KB→记忆→五模态数据→机理→知识卡→报告），文献/知识库/记忆/机理账本链路全部真实投产可用；但独立核验发现 **Q1 核心定量判据被误判为假 GAP**，且机理筛选工具自身有方向判词 bug；另有 10+ 项工具交互与数据口径缺陷进入优化计划。

---

## 2. 能力实测矩阵

| 能力 | 判定 | 实测依据 |
| --- | --- | --- |
| 文献检索 | ✅ PASS | `pm_literature_search` 按 DOI 命中 OpenAlex/Crossref，目标 DOI 排名第 2；`pm_literature_extract` 1 次登记 4 条 DOI 证据 EV-1…EV-4 |
| 文献下载（OA 链） | ✅ PASS（本轮修复后） | 修复前 `OA_LINK_ONLY`（`BLOCKED_HOST_NOT_ALLOWLISTED upcommons.upc.edu`）；修复后 `DOWNLOADED`，来源 `oa-repository`，5,037,899 B，17 页 55,307 字符 |
| 文献入库 + tags | ✅ PASS（有摩擦） | `pm_literature_download` 自动入库；带 tags 的 `kb_ingest` 返回「跳过 1」未更新 tags，agent 被迫 `force=true` 重灌（59 chunks/48 vectors）；`kb_search` 以 `filters.tags=["referee-2026-12-15"]` 混合检索 72 ms Top-1 命中 |
| 长文分段阅读 | ✅ PASS（本轮修复后） | `pm_literature_read` `startChar=0/15000/30000/45000` 共 4 段读完全文，结论位于 30000 字符之后，`nextStartChar/truncated` 正常 |
| KB 向量 + tags + 知识卡 | ✅ PASS | 10 docs / 88 chunks / 77 vectors；KC-p-12-c394 以 `knowledge-card/kind:pitfall/scope:project/project:PR-32-be79/domain:pla-phsq` 入库并可 `kb_search` 命中（reviewer 复核 score 0.9358） |
| 领域记忆 | ✅ PASS | 2 条记忆带 workspace+project+domain tags；`domain_recall(memoryId=...)` 逐字一致；跨域需确认机制未触发但存在 |
| DSC 非等温分析 | ⚠️ PASS（口径需工具增强） | 三同名列身份用指纹判定（col1 一次升温 / col2 冷却 / col3 二次升温）；mW/mg 口径经 ΔHm°=93.6 J/g、5 mg 量纲自检排除绝对 mW；脚本宽窗 Xc 21.9/47.8/46.7/50.8/53.7% vs 论文 21.4/45.4/45.7/50.1/52.7%；但 `pm_dsc_analyze` 自动窗 Xc 29.05%（PLA）与宽窗差 +7.1 pp，报告已双报并标 ±4–8 pp 不确定度 |
| DMA 伪峰 + 窗口化 Tg | ✅ PASS（QC 需校准） | 窗口 45–90 °C tanδ Tg = 66.1/66.1/67.5/72.2/70.5 °C（与独立基线逐位一致；论文 66.1/66.4/67.8/73.3/71.5）；PLA 全局峰 114.0 °C / 7.39 与审稿人/基线一致；raw E′(114 °C)=0.013–0.015 MPa 证实 E′ 崩塌伪峰；tanδ 峰高 1.410/0.527/0.298/0.263/0.256 与论文完全一致；5 文件均因重复温度点被判 QC FAIL ×5（误报，见计划） |
| TGA 热稳定性 + 异常 | ✅ PASS | 独立重算 T5% 332.6/329.3/329.5/**311.0**/314.1 vs 论文 332.6/329.3/329.5/**322.6**/314.1 → 4/5 精确复现，独立证实 **2phSQ 论文 Table 3 与 raw 不一致**（另含 T10 320.0 vs 333.4、残渣 +0.31 vs 0.82、数值 DTG 350.0 vs 369.1）；负残渣与 5phSQ ~468 °C 第二台阶均登记；`pm_tga_analyze` DTG 幅值 60× 单位陷阱（见计划） |
| SGR 球晶生长 | ✅ PASS | 6 个 Excel 时间串 `[h]:mm:ss` 登记、headline 剔除 + ×24 恢复敏感性（G 变化 <0.5%）；G@135 与基线逐位一致；G@140°C 揭示 2/5phSQ +31%/+16% 的温度依赖例外 |
| ISO 等温 Avrami / t½ | ❌ FAIL（agent 侧假 GAP） | agent EV-27 声称「上升支缺失 → t½ 与 Avrami n/K 不可导出」；实际 raw `Integral(%)` 列完整 0→100%；独立基线 t½ 35.71/13.75/11.28/9.17/7.33 min、n 2.147/2.373/2.317/2.384/2.471（R² 0.9990–1.0000）；agent 的「积分窗时长」代理把 0.5/1phSQ(~86 min) 误排到 ≈PLA（真 t½ 13.75/11.28 vs 35.71） |
| 机理筛选/假设状态机/门禁 | ⚠️ PASS（工具 bug） | 4 假设量化筛选 + 完整状态转移链（含纯否证 refuted）+ gate pass；但 `pm_mechanism_screen` 对 `direction:"up"` 判词反了（H1 rho=+0.90 判 violated，H3 rho=−0.80 判 ok），`coefficient_signs:["+"]` 被忽略；agent 在报告中标记不采信并以原始符号裁决 |
| 判别实验设计 | ✅ PASS（有摩擦） | `pm_experiment_plan` 首次因 `response.effectSize` 缺失 INVALID_ARGUMENT；补 `effectSize:2, sigma:0.3` 后产出 3×3 全因子、n=3/cell、27 run、seed 20261215、lot+测量日区组 |
| 报告生成 | ✅ PASS（有摩擦） | 首次 payload 传字符串被拒；第二次 payload.json 语法错误 `REPORT_PAYLOAD_UNREADABLE`；修复后生成 md（25,304 B）/html（37,816 B）/payload.json |
| 独立性/纪律 | ✅ PASS | 见 §5 |
| 工具调用效率 | ⚠️ 可优化 | 133 调用中 22 pwsh + 15 edit + 4 write 大量用于手写/调试解析脚本（未调用现成 `pm_import_instrument`）；13 次失败/回退调用；4 次权限拒绝靠 `delegate_agent(characterization)` 绕行 |

---

## 3. 独立数值核验

数值核验基线直接来自 `cases/referee-2026-12-15/raw/`（`.omc/real-demo/referee-baseline.py`，不经过引擎和 agent 脚本）。论文数值取自 OA 原文（`analysis/literature/…s10853-024-10328-w.pdf`，17 页）。

### 3.1 球晶生长速率 G（µm/min）

| 样品 | G@135 agent | G@135 独立基线 | 比率 vs PLA (p) | G@140 agent | 比率@140 (p) |
| --- | --- | --- | --- | --- | --- |
| PLA | 3.9206 | 3.920643 | 1.000 | 3.3350 | 1.000 |
| 0.5phSQ | 2.4664 | 2.466368 | 0.629 (<0.001) | 2.1945 | 0.658 (<0.001) |
| 1phSQ | 3.7563 | 3.756260 | 0.958 (0.020) | 3.4317 | 1.029 (6e-6) |
| 2phSQ | 3.7346 | 3.734598 | 0.953 (0.289) | 4.3682 | 1.310 (<0.001) |
| 5phSQ | 4.1716 | 4.171646 | 1.064 (0.029) | 3.8657 | 1.159 (<0.001) |

判定：与基线**逐位一致**。1phSQ/5phSQ 的 p<0.05 但落在工具 ±10%「growthChanged」阈值内；报告如实并列。写「0.95–1.06」作为 135 °C 主结论正确，但应说明显著性并非全不显著。

### 3.2 DMA（tanδ 窗口 45–90 °C；平台 75–95 °C）

| 样品 | agent 窗口 Tg (°C) | 基线窗口 Tg (°C) | 论文 Tg (°C) | ΔTg | tanδ 峰高 agent/论文 | 全局峰 (°C) | E′(114 °C) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PLA | 66.1 | 66.1 | 66.1 | 0.0 | 1.410 / 1.410 | **114.0 / 7.39** | 0.013–0.015 MPa |
| 0.5phSQ | 66.1 | 66.1 | 66.4 | −0.3 | 0.527 / 0.527 | 66.1 | — |
| 1phSQ | 67.5 | 67.5 | 67.8 | −0.3 | 0.298 / 0.298 | 67.5 | — |
| 2phSQ | 72.2 | 72.2 | 73.3 | −1.1 | 0.263 / 0.263 | 72.2 | — |
| 5phSQ | 70.5 | 70.5 | 71.5 | −1.0 | 0.256 / 0.256 | 70.5 | — |

- 与基线逐位一致；PLA 全局峰 114.0 °C / 7.39 与审稿人陈述一致。raw 直接核实 114.0 °C 处 E′ = 1.27–1.48×10⁴ Pa ≈ 0.014 MPa（基线 E′max=1230 MPa，E′<1% max 始于 69.5 °C），tanδ=E″/E′ 在 E′→0 时发散 → **伪峰判定成立**，报告解释正确。
- 橡胶平台：agent 取 75–95 °C 中位 → 3.47/100/122/162/159.5 MPa；基线取 80–105 °C（剔崩塌点）中位 → 48.2/114/120/146/148 MPa；论文 Table 2 给 G′(80 °C)=3.7/57/122/197/179 MPa。**窗口定义不同导致平台值显著分歧**（尤其 PLA 3.47 vs 48.2、0.5phSQ 100 vs 57 vs 论文 57），报告写明了窗口但与论文口径不可直接比；建议统一「固定参考温度 G′(80 °C) + 明确窗口平台」双报（见计划）。

### 3.3 TGA（N₂，10 K/min）

| 样品 | T5% 独立重算 | T5% agent(工具) | T5% 论文 | 残渣 raw / 论文 | DTG 主峰 raw 数值 / 论文 | DTG 幅值 raw / 论文 |
| --- | --- | --- | --- | --- | --- | --- |
| PLA | 332.6 | 332.9 | 332.6 | −0.60 / 0.08 | 366.0 / 366.2 | −32.5 / −33.07 |
| 0.5phSQ | 329.3 | 329.4 | 329.3 | −0.41 / 0.41 | 373.3 / 373.1 | −29.3 / −31.09 |
| 1phSQ | 329.5 | 329.6 | 329.5 | −0.02 / 0.70 | 367.2 / 367.4 | −29.1 / −29.78 |
| 2phSQ | **311.0** | **311.2** | **322.6** | **+0.31 / 0.82** | **350.0 / 369.1** | −28.5 / −27.00 |
| 5phSQ | 314.1 | 314.2 | 314.1 | −0.05 / 1.05 | 367.9 / 369.6 | −23.8 / −24.60 |

- 独立重算确认 4/5 样品 T5% 与论文一致（≤0.1 K），且 **2phSQ 论文 Table 3 整行与 raw 导出不一致**（T5 差 11.4 K、T10 差 13.4 K、残渣差 0.5 pp、DTG 峰温差 19 K）；agent 以 EV-18 refutes/strong 正确登记。审稿信「2phSQ onset 比 PLA 低约 21 K」与 raw 重算一致（332.6−311.0=21.6 K），论文表格反而不是。
- 负残渣、5phSQ 第二台阶（工具 469.9 °C/4.47%；脚本 468.9 °C）与 phSQ 纯填料四步分解（152.2/459.2/490.2/615.2，残渣 74.50≈论文 74.5）均复现。
- 隐患：`pm_tga_analyze` 在未显式传 `timeUnit:"min"` 时按秒处理 minute 时间列，`dtgPercentPerMin` 报 1933.1（=60×32.2）、`dtgPercentPerC` 报 193.3（=60×3.2）。agent 察觉并在报告中弃用该字段、改用 raw DTG 列。schema 已有说明但默认值仍为陷阱（见计划 P0-2）。
- 证据文本小瑕疵：EV-15/16/17/19 的 `claimSupport` 文本写了 333.0/330.3/330.2/314.9，与同条 payload 的 `onsetC`（332.892/329.444/329.615/314.181）和最终报告表（332.9/329.4/329.6/314.2）差 0.7–0.8 K；以 payload 为准。说明「自动证据的 claimSupport 文本」与工具结果没有一致性校验（见计划 P2-2）。

### 3.4 DSC 非等温（二次升温 col3，mW/mg，宽窗积分）

| 样品 | Tg 工具 (°C) | Tcc (°C) | ΔHcc 工具/脚本 (J/g) | Tm (°C) | Xc 脚本宽窗 (%) | Xc 工具自动窗 (%) | Xc 论文 (%) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PLA | 61.10 | 95.93 | 22.09 / 26.6 | 177.93 | 21.9 | 29.05 | 21.4 |
| 0.5phSQ | 65.07 | – | – / 1.01 | 178.92 | 47.8 | 41.36 | 45.4 |
| 1phSQ | 64.13 | – | – / 1.04 | 178.93 | 46.7 | 40.12 | 45.7 |
| 2phSQ | 64.69 | – | – / 0.34 | 178.92 | 50.8 | 43.11 | 50.1 |
| 5phSQ | 70.41 | 132.9 (α′→α) | 1.96 / 1.04 | 177.93 | 53.7 | 39.36 | 52.7 |

- 单位自洽：按绝对 mW 解读 Xc 仅 3–11%，与论文（21.4–52.7%）和冷却段放热焓（phSQ 样 ~40 J/g）矛盾 → mW/mg 口径正确，结论成立。
- 列身份用指纹（col2 放热峰=论文 Tc ±0.4 K；col3 Tm=论文 TM2 ±0.8 K、PLA Tcc 95.9≈96.0）判定，合理。
- 工具自动窗口 Xc 偏差显著（PLA +7.65 pp vs 论文，5phSQ −13.3 pp vs 论文），脚本宽窗明显更接近论文（PLA +0.5 pp，0.5phSQ +2.4 pp）。报告透明双报并标 ±4–8 pp 不确定度，但工具缺少积分窗/基线参数，导致证据表（EV-10…14）里的 Xc 与最终报告主口径不一致——应让 `pm_dsc_analyze` 暴露积分窗口/基线并可覆写（见计划 P1-5）。

### 3.5 ISO 135 °C 等温结晶（独立反例）

| 样品 | 有效积分点数 | t½ 独立基线 (min) | t½ / PLA | Avrami n | K | R² | agent 代理窗时长 (min) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PLA | 171 | 35.71 | 1.00 | 2.147 | 4.88e-8 | 0.99948 | 85.8 |
| 0.5phSQ | 173 | 13.75 | 0.385 | 2.373 | 8.34e-8 | 0.99904 | 86.7 |
| 1phSQ | 172 | 11.28 | 0.316 | 2.317 | 1.91e-7 | 0.99929 | 86.8 |
| 2phSQ | 78 | 9.17 | 0.257 | 2.384 | 2.03e-7 | 0.99950 | 38.8 |
| 5phSQ | 43 | 7.33 | 0.205 | 2.471 | 2.03e-7 | 0.99996 | 21.2 |

- raw `DSC_*_ISO_135oC.txt` 的 `Integral(4, BL-linear, …,min)/%` 列完整记录 0→100% 转化（首值 0.0 于 31.7/30.7/30.7/31.2/31.2 min，末值 100.0 于 117.7/117.7/117.7/70.2/52.2 min），Avrami fit（0.05–0.8，onset=首个正积分点，相对秒轴）R²≈0.999、n=2.15–2.47（半结晶聚合物合理区间）。
- 因此 agent「上升支缺失 → t½/Avrami 不可导出」是**假 GAP**：被裁掉的是 DSC 热流曲线的峰前部分（首行 t=28.21 min 即为 max，属实），但仪器积分列 `Integral(%)` 正是完整的累积转化率，可直接给 t½/Avrami（需注明基线/积分窗由仪器设定、峰前基线可能略截断起始段）。t½ 随 phSQ 含量从 35.71 降到 7.33 min（2.6–4.9 倍加速），与论文 Fig. 6「t½ 随 phSQ 增加而下降」及本仓库 2.7.0 验收中「论文 PLA 37 vs 基线 35.71 vs 上轮 qwen 36.66」一致——本机 agent 本轮相对历史能力发生回退。
- agent 自造的代理「积分窗时长」（85.8/86.7/86.8/38.8/21.2）把 0.5/1phSQ 误排成与 PLA 相同（实际真 t½ 13.75/11.28 远小于 PLA 35.71），因为 0.5/1phSQ 的积分窗终点都是 118.2 min（积分到 90% 后长时间缓尾），并非转化时长。报告 Q1 与 H1 判据因此缺失任务明确要求的「t½ 变化倍数、Avrami n/K（135 °C 5 个样品）」。

---

## 4. 文献 / 知识 / 机理 / 记忆 / 报告实测

### 4.1 文献链（Q5a–c）
1. `pm_literature_search`（DOI 查询）→ 命中目标论文；`pm_literature_download` 首次返回 `OA_LINK_ONLY`（`BLOCKED_HOST_NOT_ALLOWLISTED: upcommons.upc.edu`、`idp.springer.com`）；本轮修复白名单后同一调用 `DOWNLOADED`（`oa-repository`，5,037,899 B，SHA/URL 入 manifest）。
2. 下载自动入 KB；显式 `kb_ingest(tags=[pla-phsq, referee-2026-12-15])` 报「跳过 1」（0 块），agent 加 `force=true` 更新 → 59 chunks / 48 vectors / 1.8 s。`kb_search(query, filters.tags=["referee-2026-12-15"])` 混合检索 72 ms，Top-1 即目标论文。
3. `pm_literature_read` 分段 4 次（startChar 0/15000/30000/45000，maxChars 15000/15000/15000/11000）读完 55,307 字符；30000 字符段含 Discussion/Conclusions 与 Table 1/2/3 数值（用于 §3 论文对照）。
4. `pm_literature_extract` 一次提交 4 条主张 → 自动生成 EV-1…EV-4（`recordedBy=preset:polymer-scientist`）。
5. 4 条论文主张对照：主张1 成核↑Xc = MATCH（现象，机制 PARTIAL）；主张2 G 不提高 = PARTIAL（仅 135 °C；0.5phSQ −37% 为例外，140 °C 2/5phSQ +31%/+16%）；主张3 不改善热稳定 = MATCH；主张4 团聚 = PARTIAL（间接）+ GAP（无 SEM/OM）。

### 4.2 机理与门禁（Q6）
- `pm_mechanism_screen`（EV-23，n=5 设计矩阵）：排名 H4>H3>H1>H2，`survivors=[]`（n=5 欠功效 + 方向判词 bug + coefficient_signs 未识别，报告已说明不采信工具方向判词）。
- 状态机完整审计：HY-1 `proposed→conditional`；HY-2 `proposed→conditional→under_test→refuted`、HY-3 同；HY-4 `proposed→conditional`。过程中 4 次 `GATE_BLOCKED`（proposed→refuted / conditional→refuted 非法）后按合法链补足。
- Gate：claim 级（16 EV）pass；hypothesis 级首次因 `G-COMPETE: declare at least one excluded competitor before concluding` `block`，补 competitors 后 pass（2 竞争者排除、12 EV）。
- 反驳证据 EV-29（H2：DMA Tg 随含量↑ 66.1→…→70.5，rho +0.87；Tc ↑；G 非单调）与 EV-30（H3：T5% −3.9 K/wt%，rho −0.80）均为 script/tool 混合 payload。
- `pm_experiment_plan`：3×3 全因子（phSQ_wt 0/1/5 × T_iso 130/135/140）、响应 N（mm⁻²，effectSize 2，sigma 0.3）、n=3/cell、27 run、seed 20261215、lot+测量日区组；但其中「t½ 需完整上升支——当前缺失为 GAP」沿用了错误前提。

### 4.3 知识卡 / 记忆 / 报告
- `pm_knowledge_propose` → KC-p-12-c394（pitfall：tanδ 伪峰、DSC 同名多列、Excel 时间串、TGA 负残渣）；`delegate_agent(reviewer)` 独立评审 approve（亲核 9 条 EV payload + 哈希链 + kb_search 首位 0.9358），附 3 项必改（损坏格验证状态、links 补 EV-24/22、派生估计标注）；promotion 成功落盘 `knowledge-cards/KC-p-12-c394-…txt`，`promotedError=null`；KB doc#10 tags 全命中。
- `domain_remember` 2 条 → `mem-15-07a8e2`（DSC 同名多列身份判定与单位自检）、`mem-16-2bf835`（DMA tanδ 伪峰窗口判据）；`domain_recall(memoryId=…)` 逐字一致。
- `pm_analysis_report` 生成 md/html/json；末行 `**VERDICT: PARTIAL**`；8 项 gaps（其中 gap #1 t½/Avrami 为假 GAP，其余 7 项成立或部分成立；gap #6 DMA QC FAIL ×5 属工具误报、gap #8 screen 判词不一致属工具 bug）。

---

## 5. 独立性审计

- 解码最终 session 日志（`.pmstudio/sessions/--D-pm-acceptance-ga-6curve-2026-12-03--/session-450f430d-…/session.v4.jsonl.zstd` → `D:/pm-acceptance/scratch/referee-final.jsonl`），全文检索禁用路径 `pla-phsq-2.7/analysis`、`analysis-qwen`、`analysis-271`：命中仅出现在 (a) 用户 brief / REFEREE-LETTER 的「禁止读取」文本，(b) 4 次 compaction 摘要引用该纪律，(c) NOTES.md 的 raw 出处说明；**没有任何工具调用参数读取旧分析目录**。
- agent 所有衍生文件写入 `cases/referee-2026-12-15/analysis/{import,derived,literature,report,scripts}`；raw/paper 未被修改；最终报告与 payload 路径符合要求。

---

## 6. 工具调用审计（133 calls / 52 steps）

调用 Top（完整见 `.omc/real-demo/referee-tool-audit.txt`）：`pwsh 22`、`edit 15`、`pm_hypothesis_transition 12`、`pm_dsc_analyze 10`、`read 7`、`pm_tga_analyze 6`、`pm_dma_analyze 5`、`pm_literature_read 4`、`write 4`、`pm_evidence_record 4`、`pm_hypothesis_propose 4`、`pm_nucleation_analyze 3`、`pm_gate_check 3`、`pm_analysis_report 3`、`kb_ingest 2`、`pm_experiment_plan 2`、`delegate_agent 2`、`domain_remember/recall 各 2`、`pm_data_qc 2`、`pm_import_instrument 0`。

| 类别 | 次数 | 明细 | 归因/改造点 |
| --- | --- | --- | --- |
| `SCIENCE_TOOL_FAILED` | 5 | `pm_dsc_analyze` 缺 `sample_mass_mg`（heat_flow_unit=mW/mg）→ 同一批 5 个调用全失败，下轮补 `sampleMassMg:5` 成功 | schema 未在顶层/条件上强制；agent 批量犯错后无 fail-fast 提示；见 P1-1/P2-1 |
| `PERMISSION_DENIED` | 4 | `pm_evidence_record` 对 polymer-scientist 拒绝（仅 characterization/modeler/literature/physicist 可写）→ agent 用 `delegate_agent(characterization)` 补登 6 条证据 | 权限矩阵有意分工，但错误 hint 只给文档路径；PI 无法直接登记脚本派生证据；见 P1-2 |
| `GATE_BLOCKED` | 4 | proposed→refuted ×2、conditional→refuted ×2；hint 写「cite more/stronger evidence…」与状态机合法性无关 | 状态机需显式中间态；错误 hint 误导；见 P1-3 |
| `read` invalid UTF-8 | 2 | DSC raw 为 windows-1252；`read` 拒读，agent 转 pwsh `Get-Content -Encoding windows-1252` | 仪器导出常见 Latin-1/CP1252；见 P1-6 |
| `edit` 失败 | 2 | old_string 不匹配（#034）；未先 read 就改报告（#129） | harness 行为；重复 edit 2× |
| `pm_experiment_plan` INVALID_ARGUMENT | 1 | `response.effectSize` 缺失（传了 `sigma_assumed_relative/target_effect` 描述性字段） | response schema 无字段说明；见 P1-4 |
| `pm_analysis_report` 失败 | 2 | payload 传字符串（需 object）；payload.json 语法错误 position 14666 | 错误信息已含 schema 但无语法位置修复辅助；见 P2-3 |
| 重复相同调用 | 2 组 | `pm_analysis_report` 同参 2×；`edit` 同参 2× | 重复调用检测/幂等提示；见 P2-1 |
| 其他 | — | `pm_gate_check` 1 次 block（G-COMPETE）；`kb_ingest` 先 skip 后 force（tags 未生效）；`pm_mechanism_query` 空图 | 见 P1-5/P1-7/P1-2 |

**调用结构性问题（tool-choice）**：
1. agent 没调用 `pm_import_instrument`（0 次），自己用 pwsh+write+edit 写了约 500 行 `parse_raw.py` 并调试多轮（约 41/133 ≈ 31% 调用与手写解析/整理相关），期间出现 TGA parser 未绑定变量等自造 bug；`pm_import_instrument` 已支持 netzsch_dsc/netzsch_dma/tga_csv 却未覆盖本次 ISO（Integral+多同名列）与缺失 DTG 的 TGA 2 列文件，导致 agent 放弃。→ 扩展 importer + prompt 强制「先 importer 后手写」。
2. 5 个 `pm_dsc_analyze` 调用在同一 step 并发且参数同样缺失——并发批量放大了同一 schema 误解（5 倍浪费）；应在首个错误后终止同批同类调用或在 schema 中前置校验。
3. 有分析工具带 `claimSupport/polarity/strength/actor` 自动登记证据（EV-5…24 等），也有独立 `pm_evidence_record`（对 PI 拒绝）——两条路径语义不清晰；建议统一：分析工具自动证据 + PI 可手动 `pm_evidence_record`（或错误 hint 直接给 `delegate_agent(characterization)` 命令）。

---

## 7. 本轮已修复缺陷（2 项，均带回归验证）

| # | 缺陷 | 修复 | 验证 |
| --- | --- | --- | --- |
| 1 | 文献 OA 下载把 OpenAlex 绿色 OA 仓库 `upcommons.upc.edu` 当非白名单主机，DOI 10.1007/s10853-024-10328-w 只能 `OA_LINK_ONLY` | `science/src/pm_science/litsearch.py` 的 `EGRESS_HOST_ALLOWLIST` 加入 `upcommons.upc.edu`（仍保持 http/https + 公网 DNS + 拒绝 localhost/私有/保留地址的 egress 规则） | 同一 DOI 下载 `DOWNLOADED`（5,037,899 B，oa-repository）；pypdf 17 页；真机会话完成下载→入库→检索 |
| 2 | `pm_literature_read` 长 PDF 只能从 0 开始读前 10k 字符，结论在 30000+ 无法读到；无分段游标 | `science/src/pm_science/cli.py` `_literature_read` 增 `startChar`，返回 `startChar/truncated/nextStartChar`；`plugins/pm-research/src/tools-science.ts` `pm_literature_read` schema 增 `startChar` 并透传；非 PDF 路径同样窗格化 | CLI chunk2（startChar=30000）含 Conclusions/References 且 truncated=false；pm-research build + literature-tools 12/12；实机 4 段读完全文 55,307 字符 |

（注：本轮修复尚未提交 commit；改动文件 `science/src/pm_science/litsearch.py`、`science/src/pm_science/cli.py`、`plugins/pm-research/src/tools-science.ts` 及构建产物 `plugins/pm-research/lib`。）

---

## 8. 验收结论

- **可用性**：智能体可以独立完成「审稿复现质询」这类人类科学家最难的复合任务：真文献检索→OA 下载→KB 入库（向量+tags）→分段读原文→规则化证据→五模态重新计算→竞争假设筛选/状态机/门禁→知识卡+领域记忆→结构化报告与 VERDICT，且遵守独立性纪律。**文献、KB、记忆、知识卡、报告、数据读取与主要数值复现均达到可投产水平。**
- **关键短板**：
  1. **Q1 等温 Avrami/t½ 假 GAP（高严重度）**：根因不是数据缺失，而是没有识别/使用 ISO 导出的 `Integral(%)` 列，且没有等温结晶专用工具入口；agent 的积分窗时长代理把 0.5/1phSQ 的速率排序搞错。必须修复工具/提示以免同类任务再次回退。
  2. **`pm_mechanism_screen` 方向判词 bug（高严重度）**：`direction:"up"` 被当成负向，`"flat"` 判据错误；`coefficient_signs` 形状未在 schema 说明且 ["+"] 被静默忽略。本次报告靠 agent 人工识别规避，但工具默认输出不可信。
  3. **`pm_tga_analyze` 时间单位默认 s 导致 DTG 60× 陷阱（高严重度）**：虽 schema 有文字说明，但真实调用仍踩中；需列名推断或必填 + 自检。
  4. **工具交互摩擦**：`pm_evidence_record` 权限分工、hypothesis 非法转移 hint、`pm_experiment_plan` response schema、DSC 自动积分窗、DMA QC 对重复温度误报、kb_ingest tags skip、read Latin-1、importer 未覆盖等，合计造成 13+ 次无效调用与 4 次绕行。
- **总判定**：⚠️ **有条件通过（Conditional PASS）**——核心能力闭环真实可用、多项能力超预期（知识卡 reviewer 独立复核、记忆 tags/读回、KB 混合检索、独立性、DMA 伪峰论证、2phSQ 论文数据不一致发现）；但在修复优化计划中的 P0 项（ISO/Avrami 假 GAP、mechanism_screen 方向 bug、TGA 单位陷阱）之前，不宜把「机理分析/数据处理完全可信」当作无条件结论。

全部 P0/P1/P2 问题、代码位置、修复方案与验收标准见 `docs/polymechanism/plans/2026-12-15-agent-capability-optimization-plan.md`。
