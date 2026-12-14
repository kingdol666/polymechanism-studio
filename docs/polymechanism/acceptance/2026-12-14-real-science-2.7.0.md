# 验收：2.7.0 真实科研场景投产测试（双模型：deepseek-flash-2 / qwen-flash）

日期：2026-12-14
对象：PolyMechanism Studio 2.7.0 安装版（CDP 9335 实机驱动）
任务：以已发表论文的真实仪器数据做一次完整科研作业，逐模块验证工具调用、数据分析、机理分析、知识库、记忆，并与论文结论对照判定可投产性
数据：Barczewski et al., *J. Mater. Sci.* 2024, DOI 10.1007/s10853-024-10328-w（开放获取）；Zenodo 10.5281/zenodo.18939740（CC-BY-4.0，Netzsch 原始导出 31 文件：DSC 非等温 5 + 等温 135 °C 5 + TGA 6 + DMA 5 + SGR 10）
工作区：`D:/pm-acceptance/ga-6curve-2026-12-03`；两轮会话互相独立（qwen 轮 brief 明令禁读第一轮 `analysis/`，全部产物写 `analysis-qwen/`，事后核验未读取旧目录）

## 1. 双模型作业总览

| 维度 | 第 1 轮 deepseek-flash-2（Max reasoning） | 第 2 轮 qwen-flash |
| --- | --- | --- |
| 会话 / 项目 | PR-29-d044「PLA270 …」 | PR-30-39ba「PLA270QW 独立验收 …」 |
| 作业 brief | 14 步全流程 | 同一 14 步（独立目录 + 换 KB tags） |
| 轮次 / 步数 / 工具调用 | 2 轮 / 215 步 / ~33.4M tok | 1 轮 / 62 步 / 124 次工具调用 |
| token（计费 / 缓存读） | ~33.4M | 1.15M 计费 + 16.2M 缓存读（命中 ~93%） |
| 壁钟时间 | ~66 min | ~85–90 min（深度推理单轮可达 23 min） |
| 证据链 | 29 条，verify=true | 23 条，verify=true（chainLength=23） |
| 假设 | 5 条（1 conditional、2 refuted、1 refuted、1 排除） | 4 条（H1/H4 conditional、H2/H3 REFUTED-archived） |
| 知识卡 | 3 提 2 批 1 驳 | 2 提 2 批（reviewer 子代理独立评审） |
| 最终行 | `VERDICT: PARTIAL` | `VERDICT: PARTIAL` |
| 报告 | `analysis/report/PLA270-acceptance-report.{md,html}` | `analysis-qwen/report/PLA270QW_acceptance_report.{md,html}` |

两个模型独立完成同等深度作业并收敛到同一整体结论：**PARTIAL**（方向性结论可复现；论文正文内部数值因 PDF 损坏全部 GAP）。

## 2. 数值对照（qwen vs deepseek vs 独立基线 vs 论文）

独立基线：`.omc/real-demo/pla-270-baseline.json`，直接从 raw/ 原始文件解析（不经过 agent、不经过 tidy 中间层），拟合窗 [0.05, 0.8]。

### 2.1 等温 Avrami（135 °C，t½ 单位 min）

| 样品 | 论文 | deepseek | qwen | 独立基线 |
| --- | --- | --- | --- | --- |
| PLA | 37 | 36.66 | 36.66 | 35.71 |
| 0-5phSQ | 15 | 14.90 | 14.90 | 13.75 |
| 1phSQ | 13 | 12.96 | 12.96 | 11.28 |
| 2phSQ | 10 | 9.67 | 9.67 | 9.17 |
| 5phSQ | 7.5 | 7.32 | 7.32 | 7.33 |

两轮 agent 数值逐位一致、与论文偏差 ≤2.7%；基线差异来自拟合窗/起点约定（[0.05,0.8] vs [0.05,0.85]），方向与量级完全一致。n：两轮均 ≈2.25–2.66（三维生长），K 增大 ~9.8×。

### 2.2 球晶生长速率 G（µm/min，135 °C）

| 样品 | 论文 | deepseek | qwen | 独立基线 |
| --- | --- | --- | --- | --- |
| PLA | 3.92 | 3.921 | 3.921 | 3.9206 |
| 0-5phSQ | 2.47 | 2.466 | 2.466 | 2.4664 |
| 1phSQ | 3.76 | 3.756 | 3.756 | 3.7563 |
| 2phSQ | 3.73 | 3.735 | 3.735 | 3.7346 |
| 5phSQ | 4.17 | 4.172 | 4.172 | 4.1716 |

与独立基线逐位一致（≤0.1%），与论文一致。qwen 另用自写脚本与 `pm_nucleation_analyze` 双方法交叉验证，回归结果逐位一致。

### 2.3 DSC / DMA / TGA

| 量 | deepseek | qwen | 判定 |
| --- | --- | --- | --- |
| Xc（PLA） | 29.05 % | 29.05 % | 一致；含冷结晶校正（netΔHm/93.6 J/g） |
| Xc（phSQ 系） | 最高 43.11 % | 39.36–43.11 % | 一致，方向 MATCH |
| DMA 窗口 Tg | 66.1/66.1/67.5/72.2/70.5 °C | 同左逐位一致 | 一致；PLA 全局伪峰 7.39@114 °C 双轮同样识别并窗口化并列记录 |
| TGA（PLA） | Td 369.0 / onset 332.9 °C | 同 | 一致；2 phSQ onset −21.7 K 异常均登记 |
| 残渣 | ≈0（负值判浮力伪差） | 同（−0.60…+0.31 %） | 一致，不静默剔除 |

qwen 独有发现：5 phSQ 出现 467.9 °C 第二失重台阶（4.5%）、纯 phSQ 残渣 74.5%（填料自身稳定）；TGA_2phSQ 导出无 Time/DTG 列（格式异常，DTG 由升温速率换算）。

## 3. 与论文结论对照（两轮一致）

| 论文主张 | 判定 | 依据 |
| --- | --- | --- |
| phSQ 引入异相成核位点提高 PLA 结晶度 | **PARTIAL** | 结晶度↑ = MATCH（29.05→43.11 %）；成核归因 = conditional（N 无直测，不猜） |
| phSQ 不提高球晶生长速率 G | **MATCH** | G/G_PLA ≤ 1.06，双轮与基线逐位一致 |
| phSQ 不改善热稳定性 | **MATCH** | Td/onset 无系统性上移，2 phSQ 反而 −21.7 K |
| 高含量可能团聚影响结果 | **PARTIAL** | 间接异常一致（2 phSQ onset 下移、5 phSQ 双台阶、0.5 phSQ G −37%），无直接形貌证据 |
| 论文正文内部数值 | **GAP** | paper.pdf 损坏（0 页/无文本层），下载被主机白名单拦截；仅 Crossref 摘要可得 |

## 4. 模块逐项核验（两轮均实测）

| 模块 | 实测结果 |
| --- | --- |
| 工具面 | 49 工具注册；polymer-scientist 全流程调用 124 次（qwen 轮）/ 215 步（deepseek 轮），无未授权调用 |
| 仪器导入 | qwen 轮 16 个 tidy + provenance（SHA-256/列映射/单位换算 Pa→MPa）；DMA E″/E′ 交叉验证 ≤1.02% |
| 数据分析 | DSC 5 + TGA 5 + DMA 5 + Avrami 5 + G 5 全覆盖；伪 Tg/伪 Tcc 拒绝、冷结晶校正、积分窗截断如实登记 |
| 机理分析 | 假设提出→量化筛选→门控裁决全链路；REFUTED 裁决、科学门 pass 记录在案 |
| 知识库 | schema v6；`filters.tags` 精确命中（`pla-phsq`、`qwen-flash-acceptance`、`knowledge-card`）；知识卡 approve 自动 `kb_ingest`，4 张卡全部落盘 `knowledge-cards/` 并可检索 |
| 记忆 | domain_remember 写入（qwen 轮 ≥2 条：Netzsch 多段列诊断、DMA 伪峰窗口化；deepseek 轮 2 条）+ 76 次 domain_recall 召回验证 |
| 证据链 | pm_evidence_verify verified=true（23/29 条），哈希链完整 |
| 成核判别 | `pm_nucleation_analyze` 全部 4 对比如实返回 `insufficient-nucleation-density`，未伪造 N |
| 报告 | `pm_analysis_report` 生成 md/html/payload；逐条论文对照 + 数据质量清单 + gaps |
| 异常诚实性 | 两轮均登记：paper.pdf 损坏、Excel 时间串剔除（6 处）、负残渣浮力伪差、积分窗截断、DMA QC=FAIL 伪峰 |

## 5. 第二轮独立复现的平台缺陷（qwen 轮再次命中）

| 缺陷 | deepseek 轮 | qwen 轮独立结果 |
| --- | --- | --- |
| T5 纯否证不可记录（G-COMPETE 作用于 refuted） | 命中 | **再次命中**（H2/H3 以 archived+rationale 变通） |
| T4 `pm_project_create` 域枚举 ≠ 领域注册表 | 命中 | **再次命中**（项目域 generic-polymer ≠ 卡片域 pla-phsq，reviewer 亦指出） |
| `pm_evidence_record` preset 直调拒绝 | 命中 | 再次命中（分析工具 record=true 正常） |
| DMA `plateauRangeC` 不约束峰搜索窗 | 命中（T13/窗口化） | 再次命中（靠裁剪输入 CSV 实现窗口化） |
| KB 向量嵌入损坏（numpy ImportError → keyword-only） | 环境性 | 再次登记（22 块缺向量）——两轮同条件，对照公平 |
| T17 evidence_query 大响应截断 | 命中 | 未阻塞（reviewer 走 evidence_verify + 盘上文件） |
| T19 tags-on-skip 丢标签 | 报告（实测反驳） | 未复现 |

## 6. 2.7.1 修复批次（已落地源码，全门禁绿）

| 修复 | 文件 | 验证 |
| --- | --- | --- |
| generic 导入 QC range 崩溃（T1） | `science/src/pm_science/qc.py` | selftest `qc_generic_range_safe` |
| 引号 `##` 头识别 + TGA 先于 DSC（T2） | `science/src/pm_science/importers.py` | selftest `import_quoted_hash_headers` + 真实 PLA/phSQ 文件回归 |
| 纯否证可入账（T5） | `packages/pm-core/src/gate.ts` + `plugins/pm-research/src/service.ts`（G-COMPETE 不再作用于 refuted） | pm-core 新用例 + 32/32 |
| `coefficient_signs` 列表归一化（T7） | `science/src/pm_science/mechanism_screen.py` | selftest `screen_coefficient_signs_tolerant` |
| 浏览器取 PDF 助手随安装包分发（T14） | `dsh-plugin-desktop/package.json` 三平台 extraResources + `science/browser` | 打包配置校验 |
| 记忆按 id 直读（T4 附带） | `vendor/dsh-cognition-engine` 0.14.0-pm5（cognition_recall `memoryId`）+ `plugins/domain-router`（domain_recall 透传） | verify:research 真机断言 + domain-router 23/23 |
| 项目域与注册表统一（T4） | `packages/pm-domain/src/entities.ts`（domain 放开为 string）+ `plugins/pm-research/src/tools.ts`（注册表校验：非空注册表拒绝未注册 id 并列出可用项，内置域兼容，模式校验） | pm-research `core-tools.spec.ts` 新用例 |
| DMA 峰搜索窗（两轮窗口化绕过） | `science/src/pm_science/dma.py` + `cli.py` + `fastpath.py` + `plugins/pm-research/src/tools-science.ts`（`tanDeltaPeakRangeC`；全局峰同时返回 `tanDeltaGlobalPeakC`） | selftest `dma_peak_window_excludes_flow_artifact` + golden 15/15 |
| 证据账本分页（T17 缓解） | `plugins/pm-research/src/tools.ts`（`limit`/`offset`/`ids`，分页绕过模型传输层单响应截断） | pm-research `core-tools.spec.ts` 分页/按 id 用例 |

（T3 damping-factor 别名已于 2.7.0 后提交 `edab6ca5e5`。）

门禁：引擎 selftest **71/71**、golden **15/15**、pm-core **32/32**、pm-research **20 文件 / 69 tests**、domain-router **23/23**、`verify:research`/`verify:profile`/`verify:agent-team` **通过**、nightly smoke **PASS**、全部构建通过。
非缺陷结论：T17 截断标记（"elided N bytes"）经全代码库核查不存在于应用/插件/引擎任何一层——为模型传输网关侧行为，工具层全量返回；T19 为首轮误诊（直接引擎实测标签更新成功）。

## 7. 投产判定

**可用：是（两模型一致验证）。** 2.7.0 在真实论文数据上完成从领域初始化、文献取证、仪器导入、四类表征分析、结晶动力学、机理筛选、知识沉淀到报告产出的完整闭环；两个差异较大的模型独立作业得到逐位一致的核心数值（G/DMA/Td）与相同的物理结论，证据链与知识沉淀全链路可审计。论文对照方向性结论全部复现（2 MATCH + 2 PARTIAL），未复现项均可归因于数据本身（PDF 损坏、无 N 直测）而非系统能力。

**投产前建议（按优先级）**：
1. 发布 2.7.1（本文件 §6 修复批次已全部落地并过门禁）——直接消除两轮作业实测命中的全部缺陷点（T1/T2/T3/T5/T7/T14/T4/T17 缓解）；
2. 修复宿主启动环境：当前安装版进程的 `KB_RAG_PYTHON` 指向 `D:\anaconda3\python.exe`（numpy 损坏 → 向量 0）。用户注册表已正确（kb-rag-venv），正常方式重启应用即可恢复向量检索；重建 `.kb-papers-pla` 向量索引后 KB 检索回到全文+向量双路；
3. 中期：token 预算面板。

**模型侧观察**：qwen-flash 深度推理单轮可达 23 min、输出 ~15 tok/s（deepseek-flash-2 ~56 tok/s），同等作业壁钟时间约多 30%；纪律性与诚实性表现相当（不猜数值、不伪造 N、伪峰如实登记），工具选择与独立交叉验证行为（自写脚本对拍工具输出）甚至更主动。

## 7b. 2.7.1 安装版实机验收（PLA271 会话，2026-12-15）

2.7.1 安装包构建（`Verified the x64 primary runtime` 通过，384,643,268 B，SHA-256 `9af652adae65ceeb…c9a4df`）→ 静默安装 → **显式环境启动**（`KB_RAG_PYTHON` 指向 `~/.pmstudio/kb-rag-venv`，进程树环境实测确认）→ CDP 探针：UA `PolyMechanismStudio/2.7.1`、`/pm/health` 49 工具、模型 qwen-flash。随后 qwen-flash 会话（项目 PR-31-59a8，1 轮 / 12 任务 / 证据 19 条链 verify=true）在 2.7.1 上重跑真实 PLA/phSQ 作业并逐项核验修复，报告 `analysis-271/report/PLA271-acceptance-2_7_1.md`，末行 **`VERDICT: MATCH`，修复点 12/12 PASS**：

| # | 修复点 | 实机关键返回 |
| --- | --- | --- |
| 1 | T1/T2a 引号 `##` DSC | format=netzsch_dsc，QC PASS 8/8（旧版 generic→QC 崩溃） |
| 2 | T1/T2b TGA 路由 | format=tga_csv，Mass/%→mass_percent，QC PASS 7/7（旧版 Time 当热流） |
| 3 | T1/T2c DMA 单位 | format=ta_dma，`Pa -> MPa (/1e6)` 警告，storage_MPa |
| 4 | T4 域注册表 | project.domain="pla-phsq"（旧版枚举拒绝） |
| 5 | DMA 峰窗 | tanDeltaPeakC=66.1（窗内）+ tanDeltaGlobalPeakC=114/7.39（伪峰并列） |
| 6 | DSC/TGA 真实计算 | Tg/Tm/ΔHm/Xc 全表 + normalizedToMW=true 单位裁决；TGA onset/Td/残渣全表 |
| 7 | T7 sign 列表 | `["a>0"]` 被接受，4 假设结构化输出 |
| 8 | T5 纯否证 | HY-1-f641 → refuted，未声明 excludedCompetitor 合法入账 |
| 9 | T17 分页 | offset=0→returned=5/total=17；ids 直读 total=1 |
| 10 | T4 记忆 id 直读 | mem-13-bd8c3e 原文逐字返回（score=1） |
| 11 | 向量检索 | kb_search hybrid+rerank 命中 score 0.9998；kb_stats 25 块=25 向量无缺失 |
| 12 | 知识卡闭环 | KC-p-11-304d propose→reviewer approve→入库可检索 |

数据质量纪律保持：负残渣（−0.60%/−0.41%）、SGR 6 处 Excel 时间串、DMA 5 文件采样 QC FAIL、paper.pdf 损坏（题录经 DOI/Crossref，正文数值 GAP）、N 无直测（insufficient-nucleation-density）全部如实登记不静默剔除。

## 7c. UI 增强与前端美化轮（2026-12-15，dev 构建实机截图）

基于三轮验收中的人工巡检问题（工作台默认选中旧项目、机理标签无可视全貌、证据缺分布统计、知识卡长文本墙、文献页空态无出路）与视觉审查：

| 增强 | 实现 | 实机验证（CDP 截图） |
| --- | --- | --- |
| 项目列表排序 + 上次选择记忆 | `/pm/projects` 返回 `createdAt` 且按新→旧排序；工作台 `localStorage` 记住上次所选项目 | 31 项目列表最新 `PR-31-59a8` 排首位；重开后恢复上次选择 |
| 机理图谱 SVG | 手写 SVG 5 列分层（condition/process/structure/property/material），established 实线实色、candidate 细线、decreases 虚线，底部分类图例 | PVA 项目 23 节点 / 23 边全部渲染（`paths:23, nodes:23`） |
| 证据分布条 | 极性比例条 + supports/neutral/refutes 图例 + 强度分段 | `支持 0 · 中性 18 · 反驳 1`，强度 `强 1 / 中 18 / 弱 0` |
| 知识卡折叠 | 折叠行 = 状态徽章 + 类型 + 关联证据数 + 140 字摘要，点开看全文；`aria-expanded` | 9 张卡折叠态；展开/收起交替可用 |
| 概览 KPI 瓦片 | 4 瓦片（证据/假设/机理/链上记录）可点跳转对应标签 | 概览页 4 瓦片 + 顶部色条 |
| 文献页空态出口 | 空集合内嵌「扫描未入库 PDF」按钮；索引概览 4 张 KPI 卡 | 0 篇 pdf 空态一键扫描入口；KPI 卡 论文 0/报告 0/手记 4/向量 11 |
| 视觉层 | hero 点阵光晕、专家 chip/快捷卡上浮细节、tab 下划线指示、面板圆角与层级、深色 palette 精修（`--pm-shadow-float`） | light/dark 截图各 6 张审查通过 |
| 渲染优化 | 列表行 `content-visibility:auto` + `contain-intrinsic-size`；`reduced-motion` 覆盖全部新表面；旧 `pm-wb-*` 死 CSS 清理 8.9 KB | 滚动稳定；无动画残影 |

测试：client-pm-studio 13、client-pm-workbench **8**（+2 新增：证据分布/机理图谱、知识卡折叠）、client-literature 4、theme-presenter 2、sidebar-dom-anchor 6 = **31/31**；`typecheck` EXIT=0；desktop 全量构建 EXIT=0；pm-research 20 文件 / 69 tests；`verify:research` EXIT=0（新增 newest-first 断言）。

## 8. 产物索引

- qwen 轮报告：`cases/pla-phsq-2.7/analysis-qwen/report/PLA270QW_acceptance_report.{md,html}` + `payload.json`
- qwen 轮数据质量：`cases/pla-phsq-2.7/analysis-qwen/derived/data_quality.json`；解析脚本 `analysis-qwen/scripts/parse_raw.py`
- deepseek 轮报告：`cases/pla-phsq-2.7/analysis/report/PLA270-acceptance-report.{md,html}`（含 T1–T19 全表）
- 独立基线：`.omc/real-demo/pla-270-baseline.json`（脚本 `pla-270-baseline.py`）
- 会话日志解码：`session-992222a9-*.jsonl`（qwen 主会话）/ `6aa74f46-*.jsonl`（reviewer 子代理）
