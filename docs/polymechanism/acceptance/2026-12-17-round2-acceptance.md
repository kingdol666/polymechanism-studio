# 验收：ROUND2-20261217 全流程科研实机复跑（数据 × 文献 × 知识库 × 记忆 × 机理 × 跨会话复用）

日期：2026-12-17
基线：dev 构建 `dsh-plugin-desktop/lib/main.js`（2.7.1 版本号 + 2.7.2 未提交改动），CDP 9335，模型 **ustc/qwen-flash**，50 个 `pm_*` 工具
依据：
- 任务书：`D:/pm-acceptance/ga-6curve-2026-12-03/cases/round2-2026-12-17/BRIEF-R2.md`
- 数据：`cases/round2-2026-12-17/raw/`（31 个真实仪器文件，与 `referee-2026-12-16/raw` 逐字节一致；`paper/paper.pdf` SHA-256 一致，作业期间未修改）
- 新域：`domains/pla-phsq-r2/domain.json`（kbRoot `.kb-papers-pla-r2`，relatedDomains `[pla-phsq-v272]`）
- 产物：`cases/round2-2026-12-17/analysis/{import,derived,literature,report,scripts}`；证据账本 `~/.pmstudio/pm/projects/PR-35-8615/evidence.jsonl`（51 条）
- 会话日志：`.omc/real-demo/session-round2-1217-full.jsonl`（Stage A/PR-35-8615）、`.omc/real-demo/session-round2-stageB-full.jsonl`（Stage B）、两子代理 session 目录；工具审计 `.omc/real-demo/round2-1217-tool-audit.txt`

---

## 1. 作业设计与执行概况

| 项 | 结果 |
| --- | --- |
| 任务性质 | 期刊 Major Revision 复现质询 + 实验室知识沉淀：31 个原始文件重算（DSC ISO/NONISO、TGA、DMA、SGR）→ 开放文献**自行检索**（不预先给 DOI）→ 下载→自动入库→全文精读→4 条论文主张对照→机理图谱/筛选/假设状态机/门控/判别实验→知识卡评审→领域记忆→报告；随后**第二会话**（Stage B）仅用记忆/KB 复核 |
| 会话 | Stage A：会话 `session-09bc37d5-b41c-41e6-b7dd-d782aab2ab6e`，项目 `PR-35-8615`，域 `pla-phsq-r2`；2 turn / 60 steps / 151 次父会话工具调用；子代理 2 个（literature 7 calls、reviewer 11 calls）。Stage B：新会话 `session-ad919381-5d10-4afa-ad2a-7d306ecb981d`，12 steps / 18 calls / 6分21秒 |
| 关键产物 | 证据 51 条（EV-1-8260…EV-51-555d，`pm_evidence_verify verified=true, chainLength=51`；supports 10 / refutes 3 / neutral 38）；4 条假设（HY-1-3ee4 **supported**、HY-2-2c53 **refuted**、HY-3-9ff7 **conditional**、HY-4-eb9d **refuted**）；3 条机理边（ED-1-2150/ED-2-7d25/ED-3-6d33，均 candidate）；知识卡 `KC-p-14-441c` approved；域记忆 4 条（mem-19-ba5804 / mem-20-056ed5 / mem-21-1b5c46 / mem-22-cfd82e）；报告 `round2_acceptance_report.{md,html}`（15,161 B / 24,448 B，lint 0）；KB **2 docs / 62 chunks / 51 vectors**（论文 59 块 + 知识卡 3 块） |
| 墙钟与压缩 | 16:35–18:46 UTC（约 2 h 11 min）。压缩 4 次：**第 1 次 38.5 min 失败**（`summarization truncated at the token cap (incomplete checkpoint)`）；第 2 次 5.7 min 成功；第 3 次 1.8 min、第 4 次 0.2 min 成功。第 1 次失败后系统在下一步自动重试压缩并成功；期间操作者因长等待手动中止了一次 turn（在压缩已成功、T4 最后 5 段已完成后），随后以同会话续作消息（turn 2）继续，无数据丢失 |
| 稳定性 | 0 权限拒绝；0 审批请求（上一轮 Windows 沙箱临时目录挂起**本轮未复现**）；0 硬失败工具调用；仅 1 次 `GATE_BLOCKED`（同一步修正后成功）；0 个不存在的 EV 引用（报告显式 EV 16 个全部存在、51 条哈希链通过；6 次自动 `claimSupportCheck` 无失败）；脚本 7 次 pwsh 全部成功；31/31 原始文件全部 import-first，0 次直接 `read` 原始仪器文件 |

---

## 2. 任务场景与实现度评估（基于本轮实测 + 工具注册面）

### 2.1 场景支持矩阵

| 场景 | 本轮实测证据 | 实现度判断 |
| --- | --- | --- |
| 仪器原始数据导入/QC | 31/31 自动识别 5 种格式；QC 30 PASS / 1 WARN / 0 FAIL；异常识别覆盖编码混用（cp1250/utf-8-sig）、NONISO 同名 3 列、缺失单元格（ISO Integral 2phSQ 101 / 5phSQ 137）、SGR Excel 时间串 ×6、2phSQ TGA 缺 Time/DTG（合成并标 derived）、preamble 4.85 mg vs 5 mg 差异 | **高（实测通过）** |
| 实验数据处理（DSC ISO） | 5 样 `pm_isothermal_crystallization_analyze` 直接消费 Integral(%)；t½=35.7097/13.7463/11.2757/9.1667/7.3347 min；n=2.14714/2.37275/2.31744/2.38393/2.47132；R²=0.9990–0.99996；与独立基线逐位一致 | **高（实测通过）**；报告表 4 样 K/R² 显示“—”但 EV payload 中均存在（转抄遗漏） |
| 实验数据处理（SGR/成核） | 135°C：G=3.920643/2.466368/3.756260/3.734598/4.171646 µm/min，比值 1/0.629/0.958/0.953/1.064，组间 p `<1e-6`/0.0196/0.289/0.0290；140°C：G=3.334964/2.194499/3.431745/4.3682/3.865692，2/5 wt% 比值 **1.310/1.159（p<1e-6）**；无 N 列 → verdict `insufficient-nucleation-density`，不伪造 N；`significantButWithinThreshold` 正确标注 | **高（实测通过）**；但 EV-7（135°C）混合了 140°C 行（见 §4-L1） |
| 实验数据处理（DMA） | 5 样：Tg 66.1/66.1/67.5/72.2/70.5°C；PLA 全局峰 114°C/7.39 判为 E′ 塌陷伪峰；平台 48.2/114/120/146/148 MPa；E′@80 3.7/57/122/197/179 MPa；QC 在去重轴 PASS | **高（实测通过）** |
| 实验数据处理（DSC NONISO） | 15 段全部分析（5 样×3 列）；指纹判段 col1 一次升温/col2 降温/col3 二次升温；Tg/Tm/Tc/ΔHm/ΔHcc/Xc 与论文 Table 1 ±0.9K 对齐（col3 Xc 29.05→40.12–43.11%）；基线敏感 −10.2…−20.8% 全量随值报告；PLA 冷结晶 25.70 J/g（col1）、phSQ 二次升温消失 | **高（实测通过）**；col2 放热峰被工具标为 `cold_crystallization`（实为降温结晶 Tc），靠代理识别规避（见 §4-D） |
| 实验数据处理（TGA） | 6/6：onset 332.892/329.444/329.615/311.232/314.181°C；Td 369.996/370.314/371.222/349.969/368.904°C；残渣 −0.6027/−0.4106/−0.0213/+0.3067/−0.0451%；纯 phSQ 残渣 74.5045%；5phSQ 双步 368.9+469.9°C（4.47%）；`dtgUnitCrossCheck` 6/6 consistent（比值 0.996–1.007） | **高（实测通过）** |
| 实验设计 | `pm_experiment_plan` 一次成功：phSQ 0/0.5/1/2/5 × 135/140°C = 10 cells，response `N_nucleation_density` effectSize 25 / sigma 15 / mm⁻²，α=0.05 power=0.8 → n=6/格、60 runs、seed 20261217、blocking（树脂批次/POM 场次/热历史退火） | **高（实测通过）** |
| 文献检索→下载→入库 | 不提供 DOI：题名检索 8 候选 → `pm_literature_screen` 4 候选 rubric 打分 → 一次 `pm_literature_download`（domain+tags）→ `DOWNLOADED` 5,037,899 B + `kbIngest.ok=true`；`kb_stats` 1 doc/59 chunks/48 vectors；`kb_search`(321ms) 与 `kb_rag`(37ms) 均命中；3 段读完 55,307 字符；`pm_literature_extract` 4 条 + literature 子代理复核再加 6 条 DOI 证据（EV-37…EV-46，Crossref/PDF 元数据确认） | **高（实测通过）**；可选第二篇 OA 未尝试；纯 DOI 直查缺陷本轮未重测 |
| 知识库/知识卡 | 新域 KB 全程干净（最终仅论文+卡片 2 docs；无上一轮孤儿 PDF 污染）：tags `["round2-2026-12-17","pla-phsq"]`、卡片 tags 含 `knowledge-card/kind:pitfall/scope:project/project:PR-35-8615/domain:pla-phsq-r2`；卡片经 reviewer 子代理独立核验 EV-16/22/30 与哈希链后 approve，自动入 `knowledge-cards/` 且 `kb_search(tags=knowledge-card)` Top-1 命中 | **中高**：检索/入库/评审闭环可用；`scope=project` 查询跨项目泄漏（8 张卡仅 1 张本项目的）与卡片 DOI 继承问题见 §4 |
| 领域记忆与跨会话 | Stage A 写 4 条方法/陷阱（mem-19…22，强制 project/domain 标签）；Stage B **新会话**仅用检索工具：语义查询召回 4 条全部本域；memoryId 逐字回读 3 条一致；跨域 `crossDomain:true` 无 confirm → `CROSS_DOMAIN_CONFIRMATION_REQUIRED`，确认后 domains=[r2,v272] 命中 4 条全为本域；记忆规则实际改变行为（Stage B 引用 EV 前主动 `pm_evidence_query`/`verify`） | **高（实测通过）**；跨域仅展开相关域且仍要求同项目 tags，v272 的旧记忆不会命中（0 条跨域命中） |
| 机理分析 | `pm_mechanism_propose_edge` ×3 成功（ED-1 因源证据极性 neutral 自动降级 candidate，符合契约）；`pm_mechanism_screen` 4 假设：唯一存活 H4_aggregation（Tg R²=0.845、E80 R²=0.997），方向判据计入排名，warnings 3；假设状态机 4 条全部收盘（1 supported/2 refuted/1 conditional），无滞留；`pm_gate_check` pass（6 checks 0 fail）；`pm_evidence_verify` 通过 | **中高**：筛选/状态机/门控可用；**`pm_mechanism_query` 对已建边返回空**（§4-B），无 `pm_hypothesis_query` 工具（§4-C） |
| 报告与可追溯性 | `pm_analysis_report` dryRun **首次 lint 0** → 正式生成 MD/HTML（lint 0）；报告含 6 节数据表、4 条主张对照、机理/假设表、缺口 7 项；显式 EV 引用 16 个全部存在于账本、无幻觉 ID；`EV-1…EV-51` 链校验通过 | **中高**：内容与数字可靠；未输出要求的末行 `VERDICT: …`（§4-E）、文件名与任务书不一致（`round2_acceptance_report` vs `round2-2026-12-17_report`） |
| 多智能体协作 | `delegate_agent(literature)` 7 calls：独立 domain_route/scope、检索、3 段读 PDF、Crossref 元数据核验、`pm_literature_extract` 记 6 条证据；`delegate_agent(reviewer)` 11 calls：`pm_evidence_query` 3 次、`pm_evidence_verify`、`pm_knowledge_query`、`kb_search`/`kb_rag`×2、`pm_knowledge_review(approve)`；两子代理均在独立 session 留痕 | **高（实测通过）** |
| 其他已注册能力（本轮未实测） | 24 个 `pm_*` 工具未在本场景使用：`pm_waxs_analyze/pro/index`、`pm_ftir_analyze`、`pm_saxs_analyze/pro`、`pm_tensile_analyze`、`pm_rheology_analyze`、`pm_arrhenius_fit`、`pm_hermans_analyze`、`pm_model_fit`、`pm_data_qc`、`pm_fastpath`、`pm_kb_note`、`pm_mechanism_import_seed`、9 个 `pm_sim_*`；`pm_knowledge_review` 由 reviewer 子代理调用 | **已注册、需各自真实数据验收**；不能凭本轮判定其实现度 |

### 2.2 工具集成与调用质量

- 注册面：健康检查 `/pm/health` 返回 50 个 `pm_*` 工具；本轮跨父/子/Stage B 共 **187 次工具调用**（父 151 + 子 18 + Stage B 18）。
- 工具链顺畅点：`pm_import_instrument` 自动产出 `suggestedArgs` 直接喂给分析工具；分析工具自动登记/哈希化证据；`claimSupportCheck` 6 次自动数学校验无失败；`pm_experiment_plan`/`pm_literature_download(tags+domain)`/`pm_analysis_report(dryRun)` 均一次成功；`pm_hypothesis_transition` 的错误 `detail`/hint 让代理一次修正 `GATE_BLOCKED`；`pm_knowledge_review` 由子代理批准后自动入 KB。
- 工具链断点：`pm_mechanism_query` 与 `pm_mechanism_propose_edge` 不互通（§4-B）；无 `pm_hypothesis_query`（代理只能用 transition 回执与报告 JSON 推断终态，§4-C）；`pm_knowledge_query(scope=project)` 无项目过滤（§4-F）；`pm_dsc_analyze` 对降温段放热峰缺方向语义（§4-D）。

---

## 3. 实机结果详录

### 3.1 数据与科学结论（对照独立基线/论文）

- **ISO 135°C**：PLA→0.5/1/2/5 wt% t½=35.7097→13.7463/11.2757/9.1667/7.3347 min（2.60/3.17/3.90/4.87×）；n=2.14714/2.37275/2.31744/2.38393/2.47132；K=4.8847e-8/8.3383e-8/1.9133e-7/2.0323e-7/2.0315e-7 s⁻ⁿ；R²=0.999484/0.999040/0.999289/0.999500/0.999956；无 warnings。与上一轮独立基线逐位一致。
- **SGR**：135°C G 及比值见 §2.1；140°C 2/5 wt% 显著高于 PLA（+31%/+16%，p<1e-6）→ 论文“G 不提高”在 140°C 矛盾，报告判 **C2 PARTIAL**；1phSQ_140C +2.9%（p=5.84e-06）被 `significantButWithinThreshold` 正确标为“统计显著但<10%效应阈值”。
- **DMA / DSC / TGA**：数值与独立基线完全一致（见 §2.1）；DSC col3 表值 PLA Tg2 61.10/Tm2 177.93/Xc 29.05% 复现论文 Table 1 ±0.9K；Xc 绝对值差 4–9pp 归因基线模式 + 论文 Eq.1(1−φ) 填料修正；2phSQ TGA onset 311.232 vs 论文 T5% 322.6°C（差 11.4°C）登记为文件版本差异；0-5phSQ ISO preamble 4.85 mg vs 统一 5 mg 登记。
- **论文 4 主张**：C1 MATCH（N 为间接推断，EV-9 判别实验已设计）；C2 **PARTIAL**（140°C 2/5wt% G 矛盾）；C3 MATCH；C4 **PARTIAL**（间接一致，SEM/EDS/Mv 直证缺失）。
- **机理**：H4_aggregation 唯一存活（Tg/E80 二次模型 R² 0.845/0.997）；H1 方向检查通过但 Xc 形式不匹配（exp_saturation 无基线偏移）；H2 增塑符号违例/方向矛盾；H3 线性热稳定 R² 低；H1 假设终态 supported（EV-47/48 strong supports + EV-37/43），HY-2/4 refuted，HY-3 conditional（缺 SEM/EDS/Mv 直证，不升）；gate pass。H1 的 `coefficient_signs` 用 `b1` 非拟合系数名（实际 a,k），工具以 warnings 报出未阻断（报告已引用）。
- **报告缺口**：成核密度 N 直测、SEM/EDS+GPC、140°C G 矛盾归因、2phSQ TGA 版本、Xc 口径统一、期刊分区/Crossref 作者字段缺失、工具面两缺口。

### 3.2 文献与知识库

- 检索路径：短题名查询命中目标 DOI `10.1007/s10853-024-10328-w` 列第 1（8 候选）；screen 对 4 候选打分；download 一次调用成功（UPCommons OA，5,037,899 B），自动入库 `pla-phsq-r2`；KB 从 0→1 doc/59 chunks/48 vectors；tags 检索与混合检索（含 rerank）命中；读 3 段（16,000/22,000/22,000 窗口，总 55,307 字符，truncated 收尾）；4 条主张与原文表值对照；主会话 `pm_literature_extract` 4 条 DOI 证据 + literature 子代理再记 6 条。
- 知识卡 `KC-p-14-441c`（pitfall：NONISO col2 放热峰是降温结晶 Tc 而非冷结晶，Xc 取 col3）：reviewer 逐条核对 EV-16/22/30 数值、哈希链、极性/条件后 approve；自动写入 `knowledge-cards/` 并入库（doc 2，3 chunks）；`kb_search(tags=knowledge-card)` Top-1；KB 终态 2 docs/62 chunks/51 vectors，tags/domain 均正确。
- 观察：本轮未出现上一轮“域 KB 被孤儿 PDF 污染”（终态只有论文+卡片 2 文档）；可选第二篇 OA 文献未尝试（任务书为可选，未登记失败）。

### 3.3 跨会话（Stage B）

- 新会话 12 steps/18 calls/6分21秒；只调用 `domain_scope/domain_recall×6/kb_search×2/kb_rag/pm_knowledge_query/kb_stats/pm_evidence_query/pm_evidence_verify`（+ skill/todo）。
- `domain_recall(query)` 命中 4 条（mem-19 score 4.68、mem-21 3.50、mem-20 2.57、mem-22 2.43）；memoryId 逐字回读与列表一致。
- 跨域门控：不带 `confirmCrossDomain` 返回 `CROSS_DOMAIN_CONFIRMATION_REQUIRED`（message 提示确认，domains=[r2,v272]）；带确认后 ok，命中 4 条全为 r2（v272 无本项目记忆）。
- 知识卡：`kb_search(tags=knowledge-card)` Top-1 为 KC-p-14-441c（中文 query 因库内英文占比 ~1.1%，BM25 空转、靠向量跨语言匹配，260ms）；`kb_rag` 英文同义 query Top-1 命中论文本体（非卡片）；`pm_knowledge_query(scope=project,status=approved)` 返回 8 张卡，仅 1 张属 PR-35-8615（其余 7 张来自 5 个其它项目）——确认跨项目泄漏。
- 论文 KB：`kb_stats` 2 docs/62 chunks/51 vectors；`kb_search(tags=round2-2026-12-17)` Top-1 为 Barczewski 2024（DOI 命中、score 0.9698）。KB 同时含论文与知识卡，**不带 tags 过滤会混排**（Stage B 明示此限制）。

---

## 4. 本轮发现的问题与建议（按优先级）

### P1（建议优先修复）

- **B. `pm_mechanism_query` 找不到 `pm_mechanism_propose_edge` 建立的边（功能断路）**
  - 证据：`~/.pmstudio/pm/projects/PR-35-8615/mechanism.json` 存有 `edges: [ED-1-2150, ED-2-7d25, ED-3-6d33]` 但 `nodes: []`；代理先后 3 次 `pm_mechanism_query`（两次同参 anchors `["phSQ_content","crystallization_rate"]`）均返回 `{nodes:[],edges:[],paths:[],missingKnowledge:[]}`；报告 §7 已如实记为工具缺口。
  - 根因：`packages/pm-core/src/mechanism-graph.ts` 的 `query()` 只从 `this.nodes` 解析 anchors（按 id/name/aliases/symbol），`addEdge()` 只 push 边、不建节点；无 seed 导入时 `nodes` 永远为空。
  - 建议：`addEdge` 自动物化 from/to 节点（或 `query` 对 anchors 未命中节点时回退到 `edges` 端点匹配）；补单测 `propose_edge → query(anchor=from) 返回该边`。
- **A. Harness 上下文压缩首轮 38.5 min 后失败（token cap 截断），虽重试成功但极耗时**
  - 证据：`compaction/start 16:55:35 → compaction/end 17:34:03 error="summarization truncated at the token cap (incomplete checkpoint)"`（38.5 min，无 summary 落盘）；下一步自动重试 17:36:37→17:42:18 成功（5.7 min，4152 output tokens）；后两次 1.8 min/0.2 min。压缩期间 UI 只显示“正在分析请求”，无进度/重试提示。
  - 根因候选：compaction-basic 默认 `maxTokens=65536`（高于模型 32768 默认上限？）且 qwen-flash 摘要输出撞 cap；pi-ai idle watchdog 只对 5 min 无 chunk 生效，若上游慢速流/保活则不会超时。`qwen-flash` 在 profile 未配置 compaction 专用模型/上限。
  - 建议：为 compaction 显式设置模型级 `maxTokens`/summarization model policy（或把 summary 指令收紧/分阶段），失败后快速回退并在 UI 显示重试状态；至少不要让一次压缩占 38.5 min turn 时间。
- **C. 缺 `pm_hypothesis_query`（假设状态不可经工具审计）**
  - 证据：`/pm/health` 50 工具中无该工具（仅 propose/transition）；任务书与代理都预期存在；最终回复明确写“本会话无 pm_hypothesis_query（终态以 transition 回执确认）”。当前只能靠 `/pm/projects/:id/state`（UI/HTTP）核对。
  - 建议：注册只读 `pm_hypothesis_query(projectId,status?)`（或让 `pm_evidence_query` 同风格分页返回假设）供代理收尾核对。

### P2（体验/隔离/一致性）

- **F. `pm_knowledge_query(scope="project")` 不按项目/域过滤（跨项目泄漏）**
  - 证据：主会话与 reviewer 子代理调用均返回 8 张项目卡（KC-p-7…KC-p-14），仅 KC-p-14-441c 属 PR-35-8615；Stage B 确认 7/8 来自其它 5 个项目；tool schema 无 `projectId` 字段（reviewer 甚至把项目号塞进 `preset` 参数）。
  - 建议：schema 增加 `projectId`/`domain` 过滤（缺省用 active state.projectId），返回带 projectId/domain 以便审计；默认只返回当前项目。
- **D. DSC 降温段放热峰被标为 `cold_crystallization`**
  - 证据：NONISO col2 `pm_dsc_analyze` 报 `cold_crystallization`（PLA 95.93°C/ΔHcc 5.21 J/g；1phSQ 103.93°C 等），实际是降温结晶放热 Tc；报告/记忆/知识卡都需额外解释，且代理把这条写成 pitfall 卡。工具未识别降温段或未提供“方向/段类型”参数。
  - 建议：`pm_dsc_analyze` 增加 `segmentMode:"heating"|"cooling"` 或自动从温度轴方向判定（降温段放热记 `crystallizationTc`），并在 `transitions` 中标注；避免默认错标。
- **E. 报告模板/合规细节**
  - 报告文件名实际为 `round2_acceptance_report.{md,html}`（任务书要求 `round2-2026-12-17_report`）；报告与最终回复均**没有末行 `VERDICT: PARTIAL|…`**（grep `VERDICT:`=0；结论只有 1–5 点与下一步）；`REPORT_PAYLOAD_SCHEMA` 无 verdict/gaps 字段，lint 也不检查 verdict 行。
  - ISO 表仅 PLA 行填了 K/R²（EV-2…EV-6 payload 均有 K/r2；报告其余 4 行显示“—”），转抄完整性不足。
  - Todo 收尾未更新：Stage A 最后一条 `todo/write` 停在 continuation 开头（T6 in_progress、T7/T8 pending），终态 UI 仍显示“5 已完成·1 进行中·2 待处理”。
  - 建议：报告 schema 增加 `verdict`/`gaps` 或 lint 强制检查末行；任务书文件名考量；代理端收尾规则要求更新 todo。
- **G. `domain_route` 在同主题多域时报歧义且新域优先级未生效**
  - 证据：question=`PLA phSQ 等温结晶 Avrami 球晶生长速率 TGA DMA 热稳定性` → `domain:null, confidence:0.49, needsConfirmation:true`；alternatives：`pla-phsq` 17.25、`pla-phsq-v272` 17.25、`pla-phsq-r2` 16.75（r2 priority=5 未参与/未打破排序）；确认问题只列前两名旧域。代理按任务书直接选 r2。
  - 建议：优先级加权/同关键词域冲突时提示 priority 或建议归档旧域；`domain_route` 返回全部候选含 r2。
- **H. 知识卡入库元数据继承论文 DOI**
  - 证据：`.kb-papers-pla-r2` `docs` 第 2 行（KC-p-14-441c txt）`doi=10.1007/s10853-024-10328-w`、year 2026、journal null；`kb_search` 渲染卡片的引用链接指向论文 DOI。卡片并非该论文，引用会误导。
  - 建议：promote 时 card doc `doi=null`（或 `doi` 留空、title 含 card id），引用渲染按 card id/来源项目而非论文 DOI。
- **I. 知识卡搜索无 score 显示；KB 混合 doc kind 需 tags/kind 过滤**
  - 证据：Stage B `kb_search(tags=knowledge-card)` 渲染无 score（仅“混合检索 · 260ms”），论文 query 有 score 0.9698；`kb_rag` quick 中文 query 命中论文而非卡片（语言路由提示库内英文 ~1.1%）；KB 同时含论文/卡片，不带 tags 混排（Stage B 明示）。
  - 建议：渲染统一显示 score；知识卡检索默认 kind/text 或按 tag 自动优先；文档/skill 明确混合库检索要带 tags/kind。

### P3（证据卫生/文档）

- **L1. EV-7 混合温度**：`pm_nucleation_analyze` 第一次在合并 10 样（含 140°C）上以 `reference=PLA_135C` 运行，EV-7 payload 因此含 9 组比较（其中 5 组是 140°C 样 vs PLA_135C 的无意义比值）；EV-8 才是干净的 140°C 子集。报告只引用 EV-7 的 135°C 行与 EV-8 的 140°C 行，科学结论未受影响；建议合并脚本按温度拆分后再分析，避免证据载荷混入跨温度比较。
- **L2. H1 coefficient_signs 名称**：H1 用 `{"b1":">0"}` 但 exp_saturation 拟合系数名是 a,k，`pm_mechanism_screen` 给出 2 条 warning（未阻断，方向检查通过）；可用 warning 里的 fitted coeff 名修正。
- **L3. 领域记忆是项目作用域**：`domain_recall` 始终按 `project:<id>` 过滤，跨域确认后 v272 无同项目记忆命中（0 条）；若期望“同一领域跨项目复用经验”，需要额外提供 domain-only 召回模式或文档说明。
- **L4. 编译/回归未重跑**：本轮只做运行态验证，未修改源码；上一轮 81/81 selftest、75/75 pm-research 等结果仍见 `2026-12-16-optimization-acceptance.md`。

### 上轮残留项状态（本轮复核）

| 上轮问题 | 本轮结果 |
| --- | --- |
| 上下文压缩幻觉 EV ID | **未复现**：51 条链、报告显式 EV 全部存在、Stage B 主动 `pm_evidence_query`/`verify`；`INVALID_EVIDENCE_ID` 未触发但守卫仍生效 |
| 报告 p 值转抄错误 | **未复现**：SGR 组间 p 全部用 `growthDiffPValue*`（0.0196/0.289/0.0290、140°C p<1e-6） |
| HY-2 滞留 proposed | **未复现**：4 条假设全部终态（1 supported/2 refuted/1 conditional） |
| TGA ENOENT 路径猜测 | **未复现**：0 次 ENOENT |
| Windows 沙箱审批挂起 | **未复现**：0 approval/ask，7 次 pwsh 正常 |
| domain KB 孤儿 PDF 污染 | **未复现**：终态 2 docs（论文+卡片），无旧 PDF |
| 原生 read 拒绝 windows-1252 | **未复现**：31/31 import-first；但上游 `read` 仍不支持编码回退（未改） |
| 纯 DOI 检索不命中 | **未重测**（本轮按任务书从题名检索，命中） |
| domain_route 歧义 | 新发现/仍存在（§4-G） |

---

## 5. 结论与建议

- **核心实机作业能力可用（判定：PASS，带 P1 残留）**：真实多模态数据 31/31 导入→分析→证据→机理→知识→报告全链跑通，关键数值与独立基线/论文一致，0 权限拒绝/0 审批挂起/0 硬失败，文献“检索→筛选→下载→自动入库→全文精读→4主张→证据”全链真实成功，跨会话记忆/知识卡/KB 复用真实成功，评测/工具集成质量较 2.7.1 上轮（0 导入、4 权限拒绝等）显著提升。
- **但尚不能宣称“无保留完美”**：§4 的 P1 三项（mechanism_query 断路、compaction 38.5min 失败后重试、缺 hypothesis query）直接降低科研作业的可审计性与可靠性；P2 多项涉及知识隔离/报告格式/工具语义，应在下一轮修复并回归（优先 B、A、C，再 F、D、E）。
- **未覆盖面的诚实边界**：WAXS/FTIR/SAXS/拉伸/流变/Arrhenius/Hermans/model_fit/全部 sim 工具（24 个 pm 工具）本轮未实测；纯 DOI 直查与第二篇 OA 下载未重测；Stage B 跨域相关域无本项目记忆（0 命中）；这些需要各自真实场景单独验收，不能以外推代替实测。
