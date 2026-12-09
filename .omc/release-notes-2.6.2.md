# PolyMechanism Studio 2.6.2

发布日期：2026-12-09　|　上一版本：[2.6.1（未发布，内部验收）](2026-12-05-polymer-research-2.6.1.md)　|　2.6.0 GA：2026-12-03

## 新增分析能力（工具面 44 → 48）

| 工具 | 能力 | 论文级验证 |
| --- | --- | --- |
| `pm_tga_analyze` | onset / DTG 峰 Td / 残余 / 分步失重；`timeColumn` 等温段 dm/dt | 真实 PP-CF20：Td 439.385 °C vs 论文 439.6（Δ−0.215 °C） |
| `pm_dma_analyze` | tanδ 峰 Tg、橡胶平台 E′、交联密度 ν=E′/(3RT)、可选 Mc | 引擎真值回收（selftest） |
| `pm_arrhenius_fit` | ln(value)–1/T 拟合，Ea / 指前因子 / R² | vitrimer 数据派生 Ea 27.60/27.30 kJ/mol（R²=1.000） |
| `pm_waxs_index` | PE/PP/PLA/PET/PA6 d-spacing 晶型候选；<3 峰强制 low/ambiguous | PE 正交 (110)/(200) 候选命中 |

## 修复

- **WAXS QC 假 FAIL**：新增 `waxs_q` 量程（q ∈ [0.05, 60] nm⁻¹），`pm_saxs_pro` `qcKind=auto`——乙烯 vitrimer 8/8 FAIL → 6/6 结晶态 PASS。
- **Avrami 拟合窗口**：`fitMin/fitMax`（默认 0.05–0.85）——t½ 从全点拟合 1747/295 min 修正到 **885.6 / 74.1 min**（论文 830/63）。
- **DSC QC 误报**（2.6.1 验收发现）：baseline_drift 只拟合安静区（|y−median| ≤ 25% 跨度）；慢升温微回摆容忍 1%（真实导出 ≤0.4%）——vitrimer 12 条 DSC 4 FAIL/8 WARN → **0 FAIL / 12 WARN**。
- **fastpath**：saxs_pro 汇总直出 `peaks[]`（q/d/FWHM/amplitude 标量）；TGA/DMA 支持 timeColumn/lossColumn/tanDeltaColumn。
- **`pm_kb_note`**：KB 未配 domain 时降级为「文件已存 + KB 跳过说明」，不再整腿失败。
- **知识库向量链**（2.5.0 起遗留）：安装版 `KB_RAG_PYTHON` 运行时与模型缓存自洽后，vectors 0→N/N，kb_rag 深度检索 + reranker 正常（安装版实测 11/11 向量、hybrid 检索 7.9s 无降级）。

## 协作与知识注入

- **物理学家可写证据**（`pm_evidence_record`）；`UPGRADE_RESEARCH_261` 老库自动补 4 工具 + `thermal-analysis` / `waxs-indexing` 技能。
- 新技能：`thermal-analysis`、`waxs-indexing`（方法纪律：口径声明、候选非指标化、TGA 口径对照表）。
- 专家编排不变：总工路由（polymer-chief-route）→ 物理学家/表征/建模/文献/审稿五专家，白名单 + 权限矩阵 denied-closed。

## 质量

- 引擎 selftest 全绿（含 TGA/DMA/Arrhenius/WAXS index 真值回收）；金标准 **10/10**；pm-research **59/59**；seed+package **65/65**；typecheck 0。
- 安装版实机验收：物理学家智能体会话判 **A-（有条件，可投产）**，全部数值与独立引擎基线逐位一致；证据链 verified。
- 已知边界：NMR f_c/M₂ 绝对结晶度、ΔHm 绝对量基线校准、hkl 唯一指标化（≥3 峰才收紧）、DMA vendor 原始导入器——见验收文档。

## 安装包

| 项 | 值 |
| --- | --- |
| 文件 | `PolyMechanism-Studio-2.6.2-x64-Setup.exe` |
| 大小 | 384,558,490 B |
| SHA-256 | `7a5809a84ade012e4173e1d8ab13b846ccc39b5fdf8d592a8ec0f4f3e94c6c6a` |
| 门禁 | dist:win 全门禁：332 passed / 1 skipped、office runtime 往返、primary runtime smoke、installer verification passed |
