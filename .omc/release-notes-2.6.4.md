# PolyMechanism Studio 2.6.4

发布日期：2026-12-12　|　上一版本：v2.6.3（2026-12-11）

本轮改动全部来自 **PLA/phSQ 论文实机案例**（Barczewski et al., *J. Mater. Sci.* 2024, `10.1007/s10853-024-10328-w`；数据 Zenodo `10.5281/zenodo.18939740`）中智能体与独立基线共同暴露的三个引擎缺陷。

## 修复

### pm_dma_analyze：整数量化 E′ 导致 Infinity 崩溃

厂商 DMA 导出把 E′ 量化为整数时，二阶差分噪声恒为 0 → SNR=∞ → QC 统计输出裸 `Infinity`，宿主 JSON 解析失败（案例中 4/5 复合材料曲线报 `SCIENCE_TOOL_FAILED`）。现在零噪声地板的 SNR 输出 `null`（`qc.py`），DMA 结果可严格解析；实机复测 2phSQ tanδ 峰 72.2 °C。

### pm_tga_analyze：时间列单位不声明导致 %/min 高 60×

`timeColumn` 原按秒解释。厂商按**分钟**导出时（案例全部 TGA 文件），DTG 速率被乘了 60（1933 %/min vs 真实 32.2）。新增 `timeUnit: 's' | 'min'`（默认 s，向后兼容 PP-CF 案例的秒列）；`quality.timeUnit` 回显；fastpath 曲线参数同步支持 `timeUnit`。

### pm_mechanism_screen：minAdjR2 不可配置，小样本筛选退化为"全淘汰+排名"

`minAdjR2=0.6` 原只在引擎内部可改。n=5 的配方序列上调整 R² 必然 <0.6，导致 survivors 恒空。现在工具暴露 `minAdjR2`（及既有 `minR2` 一起），有效阈値在 `analysis.options` 回显；小样本面板可显式放宽并留档。

## 质量门

- 引擎 selftest **61/61**（新增：TGA 分钟/秒单位等价、零噪声 SNR=null、minAdjR2 可配置三项真值回收）。
- 金标准 **10/10**；pm-research **59/59**；typecheck 0。
- 实机复测（论文数据集原案）：`dma_2phSQ` 严格 JSON 解析通过；`tga_PLA`（timeUnit=min）dtgPercentPerMin **32.2**（修复前 1933）；`pm_mechanism_screen` 回显 minAdjR2=0.2。

## 案例结论（保持不变）

PLA/phSQ 论文四条主张在 2.6.3 实机会话中已全部复现：t½@135 °C 五配方 36.66/14.90/12.96/9.67/7.32 min（论文 37/15/13/10/7.5，偏差 ≤3.3%）；POM 生长速率与论文斜率逐点一致；Xc 24.77→48.72%；Td 无系统改善。机理裁决 H1（异相成核主导）为最佳工作假设（conditional），H2/H3/H4 全部有反证淘汰。2.6.4 把该案例暴露的三个工具缺陷修复，使同一工作流无需人工旁路。

## 安装包

| 门禁 | dist:win 全门禁：**332 passed / 1 skipped**、primary runtime 验证、installer verification passed |
| --- | --- |

| 项 | 值 |
| --- | --- |
| 文件 | `PolyMechanism-Studio-2.6.4-x64-Setup.exe` |
| 大小 | 384,537,471 B |
| SHA-256 | `7668be365d0f0b0241b2da02a1558499b65581c142404f5a4871a1a3c352a405` |
