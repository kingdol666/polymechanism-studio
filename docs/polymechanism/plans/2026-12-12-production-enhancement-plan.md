# PolyMechanism Studio 生产级增强计划（v2.7.0 GA 路线）

日期：2026-12-12
基线版本：**2.6.4**（已发布：tag v2.6.4，Setup 384,537,471 B，SHA-256 `7668be365d0f0b0241b2da02a1558499b65581c142404f5a4871a1a3c352a405`）
文档定位：供后续 Agent 按 PR 拆分实现的开发计划（每个 PR 独立可交付、可验收）

---

## 1. 审计基线（本次实机 + 引擎实证，2026-12-12）

### 1.1 已确认生效（可投产）

| 子系统 | 证据 |
| --- | --- |
| 工具面 48 | 安装版 `/pm/health` = 48；引擎 selftest **61/61**（含真值回收）；金标准 **10/10**；pm-research 59/59；构建门禁 332 passed/1 skipped |
| 数据分析 | 三个真实案例闭环：vitrimer（TGA Td 439.4 vs 论文 439.6）、Cellulose PLA（Xc 中位差 1.86 pp）、**PLA/phSQ（t½@135 五配方偏差 ≤3.3%，G 逐点一致，Xc 24.8→48.7%）** |
| 机理分析 | PLA/phSQ：4 条竞争假设→量化筛选→H1 最佳工作假设(conditional)、H2/H3/H4 反证淘汰；证据 EV-1…29；12 项数据质量全登记 |
| 知识库（KB） | ga-6curve 工作区：3 docs / 11 chunks / **11 vectors**（healthy）；kb_rag 深度检索 3/3 对齐（reranker）；`KB_RAG_PYTHON` 专用 venv 持久化 |
| 文献管理 | 文献页加载（跨工作区列表）；检索 503→Crossref 自动降级；PDF 右栏预览（2.5.1 修复）；下载围栏+白名单 |
| Agent/存储 | 5 专家（32/32/29/38/16 工具）白名单完整；PM 存储 28 项目 / 213 条证据 / 12 假设文件 |
| 研究工作台/认知引擎页 | 实机加载正常（28 项目列表；认知页可交互） |

### 1.2 实测发现的问题（按严重度）

| # | 问题 | 证据 | 影响 |
| --- | --- | --- | --- |
| D1 | **Agent & Skill 管理页永久卡在「正在读取…」** | 页面 6s/2 轮复读不变；渲染器 `fetch('/api/dsh-agent-skill/state')` 20s 超时无返回；未认证直连 403 | **P0**：子智能体/技能管理 UI 不可用（store 本身完好，按名字调用仍工作） |
| D2 | 更新器手动检查返回陈旧结果 | 2.6.3 发布后仍提示「2.6.2 已可用」（`updates/state.json lastNotifiedVersion` 缓存未绕过） | P1：升级体验；已用静默安装绕过 |
| D3 | 新工作区无领域注册表 | 仅 pva-oblique 有 `domains/`（3 域）；pla-phsq 等新工作区 `domain_list=[]` → 文献/KB 强制域路径摩擦、DOMAIN_REQUIRED 要求显式 kb_root | P1：新用户/新课题开箱体验 |
| D4 | 知识复用闭环空转 | 全局知识卡 **2**、项目级卡片 **0**、假设 12、证据 213 行（28 项目）——RSI 知识卡未被真实会话产出/评审沉淀 | P1：「知识复用」名存实亡 |
| D5 | KB 契约偏差 | `kb_ingest` 无 tags 参数；`pm_kb_note` 无 projectId/kb_root（DOMAIN_REQUIRED 降级已修但未进 kb_root）；literature agent 无 `pm_evidence_record` 权限 | P2：笔记/证据链不闭合 |
| D6 | DSC 转变判据误报 | PLA/phSQ：80.92 °C 伪 Tg（基线漂移台阶）、164.92 °C 熔肩标 Tcc | P1：DSC 报告需人工复核（2.6.2 只修了漂移/单调） |
| D7 | DMA 厂商格式 | 案例数据为列映射 CSV；Netzsch `.dm8d`/TA 原始导出无专用导入器；整数量化 E′ 已不再崩溃（2.6.4） | P2：DMA 不能开箱读原厂文件 |
| D8 | NMR / ΔHm 绝对量 / hkl 唯一指标化 | 前验收记录（A- 条件项） | P2：绝对结晶度与晶型唯一化受限于外部输入 |
| D9 | 文献 Zotero 通道 | zotero 插件未装（2.4.0 决策后可再评估） | P3 |
| D10 | 产出预算 | fastpath 历史门槛 <500K tok 未达成（每轮 ~55K 工具/系统上下文） | P2：成本/时延 |
| D11 | 技能面缺口 | 24 技能无 `dma-analysis`、无 `kinetics-analysis`（Avrami/Arrhenius 方法论）、无 `knowledge-curation` | P2 |

---

## 2. 目标（v2.7.0 验收标准）

1. **管理面**：Agent & Skill 页可用（列表/新建/编辑白名单/技能/删除），Host 路由 P95 <300ms。
2. **知识面**：新工作区一键初始化领域注册（模板化）；知识卡在案例收尾可被提案→评审→同步 KB；跨案例检索命中率可测。
3. **工具面**：DSC 转变判据误报清零（对 3 个历史数据集零回归）；DMA 原厂导出直读 ≥2 种格式；`kb_ingest/kb_note` 契约闭合。
4. **发布面**：更新器检查始终取最新 release；发布检查单一脚本全自动（含 digest/notes/install E2E）。
5. **验证面**：金标准按技术≥3 篇（FTIR/SAXS/TGA/DMA/拉伸补足）；夜间冒烟自动化。
6. **不可回退**：selftest 61/61、golden 10/10、pm-research 全绿、三真实案例数值不漂移。

---

## 3. PR 拆分（按依赖排序，可并行标注）

### PR-1（P0）修复 Agent & Skill 管理页数据通道
- **范围**：定位 `/api/dsh-agent-skill/state` 挂起（vendor 0.3.0-pm2 host handler 或注入作用域），修复并加超时；页面错误态显示具体原因而非永久「正在读取」。
- **文件**：`vendor/dsh-agent-skill/`（lib 与 tgz 同步，注意三方 cmp 一致）、`dsh-plugin-desktop/tests/client-agent-skill.spec.ts`（新增）、`scripts/verify-research-tools.mjs`（加 state 路由冒烟）。
- **测试**：路由 200+JSON schema；页面渲染列表；新建/保存/删除一条测试 agent 后 store 生效；403→带 token 通过。
- **验收**：实机页面 2s 内出列表；`verify:profile`/`verify:agent-team` EXIT=0。
- **依赖**：无。风险：vendor 打包一致性（升 pm3、三处版本号同步）。

### PR-2（P1）知识库与文献管理增强（契约闭合 + 新工作区开箱）
- **范围**：
  1. `kb_ingest` 增加 `tags`；`pm_kb_note` 增加 `projectId`（写入项目证据关联）与 `kbRoot`；
  2. 新工作区领域引导：`domain_list=[]` 时提供 `domain_bootstrap`（模板：generic-polymer + 用户课题），写入 `domains/` 与 active state；文献页出现「初始化领域」按钮；
  3. 文献页批量入库（目录多选→kb_ingest 队列）与「未入库 PDF 一键入库」；
  4. literature agent 增补 `pm_evidence_record`（限 literature 提取类证据）。
- **文件**：`plugins/domain-router/src/*`、`vendor/dsh-kb-rag`（pm3）、`plugins/pm-research/src/tools-literature.ts|tools-science.ts|permissions.ts`、`dsh-plugin-desktop/src/client/literature/*`、对应 spec。
- **验收**：新工作区从零到「文献页显示域+可检索」≤3 步；kb_note 笔记出现在项目证据链；tags 落库。
- **依赖**：无（可与 PR-1 并行）。

### PR-3（P1）知识复用闭环（RSI 落地）
- **范围**：
  1. 案例收尾协议：`pm_analysis_report` 后强制引导 `pm_knowledge_propose`（scientist 草案→reviewer `pm_knowledge_review`）；
  2. 知识卡 approve 后自动 `kb_ingest`（带 domain/kind 标签）并回链项目 id；
  3. `domain_recall` 在 brief 注入：chief-route 技能增加「先 recall 本域最近 5 条知识」步骤；
  4. 研究工作台知识页显示「来源项目/证据条数/被引用次数」。
- **文件**：`plugins/pm-research/src/tools-service*`、`skills/polymer-chief-route/SKILL.md`、`dsh-plugin-desktop/src/client/pm-studio/workbench.tsx`。
- **验收**：PLA/phSQ 案例复跑产出 ≥2 张已评审知识卡并入 KB；跨案例检索命中卡片。
- **依赖**：PR-2（tags）。

### PR-4（P1）DSC 转变判据加固（零回归为硬约束）
- **范围**：Tg 台阶最小幅度+平台持续性门（复用 2.6.0 自适应窗思路）；Tcc 最小面积门（肩峰不单独成转变，折叠进熔融 onset 注释）；drift 与 Tg 联动复核。
- **文件**：`science/src/pm_science/dsc.py`、`selftest.py`（新增伪台阶/肩峰负例）、`science/tests/golden/`（不改期望，仅确认通过）。
- **验收**：PLA/phSQ 12 条 DSC 无伪 Tg/Tcc；Cellulose 22 样本 Tg/Tcc/Tm/Xc 漂移 ≤ 现有中位差；golden 10/10。
- **依赖**：无。风险：判据收紧可能压低真弱信号——用 golden + 3 数据集回归锁死。

### PR-5（P2）数据工具扩展（DMA 原厂 + 表格直读 + 成核辅助）
- **范围**：
  1. `pm_import_instrument` 增 Netzsch `.dm8d`（若二进制不可解析则解析其导出 txt 布局）与 TA DMA txt/xls 列模板；
  2. CSV 前自动嗅探 Excel（`.xls/.xlsx` → 工作表转 tidy，需用户确认页签）；
  3. 新增 `pm_nucleation_analyze`（由 POM/显微图像序列或 SGR+N 表给出成核密度与生长速率联合判别；无图像时给出 N 缺测提示）——回应 PLA/phSQ 的「N 未直测」。
- **文件**：`science/src/pm_science/importers.py|dma.py|nucleation.py(新)`、`tools-science.ts`、`permissions.ts`、`skills/instrument-import|thermal-analysis`。
- **验收**：2 个厂商样本导入数值与厂商软件一致（±0.5%）；selftest 新增 3 项。
- **依赖**：需用户提供 DMA 样本（见 §5）。

### PR-6（P2）技能面与专家配置增强
- **范围**：新技能 `dma-analysis`、`kinetics-analysis`（Avrami/Arrhenius 口径与陷阱）、`knowledge-curation`（何时提案知识卡）；`agent-team-seed` 增补与升级段 `UPGRADE_270`；Agent & Skill 页支持按 agent 编辑白名单（依赖 PR-1）。
- **文件**：`skills/*`、`plugins/pm-research/src/skills.ts`、`dsh-plugin-desktop/src/agent-team-seed.ts`、对应 spec。
- **验收**：seed 测试 17/17；技能目录 27；实机编辑白名单生效。
- **依赖**：PR-1。

### PR-7（P2）更新器与发布流水线
- **范围**：手动检查绕过 `lastNotifiedVersion` 缓存（每次显式请求 GitHub releases/latest）；发布脚本 `scripts/release-check.mjs`（dist→SHA→notes 回填→tag→gh release→digest 校验收拢为一条链）；签名规划文档（Win EV/可信签名可选）。
- **文件**：`dsh-plugin-desktop/src/update-check*.ts`（或对应 route）、`scripts/release-check.mjs(新)`、`electron-runtime.spec`。
- **验收**：发布后 5 分钟内新装实例手动检查必达最新版；脚本单命令完成发布。
- **依赖**：无。

### PR-8（P2）验证与可观测性
- **范围**：
  1. 金标准补足：FTIR/SAXS/TGA/DMA/拉伸各 ≥1 篇新论文夹具（目标每技术 ≥3 篇）；
  2. fastpath/会话 token 预算：工具结果截断策略与预算面板（`pm-data` 侧统计）；
  3. 夜间冒烟：`scripts/nightly-smoke.mjs`（selftest+golden+3 案例数值比对+健康检查，失败出报告）。
- **文件**：`science/tests/golden/*`、`dsh-plugin-desktop/scripts/*`、`.github/workflows`（如启用）。
- **验收**：`verify:golden` 条目 ≥16；夜间冒烟一键运行、差异报告可读。
- **依赖**：PR-4/5 数据兼容。

### （P3，条件触发）NMR / ΔHm 绝对量 / hkl 唯一指标化
仅当用户提供原始数据（NMR FID/MSE-FID、仪器原厂 DSC、完整峰集）后立项为 PR-N；本计划不含实现，仅保留接口位（`pm_nmr_analyze` 规格草案另行编写）。

---

## 4. 里程碑

| 里程碑 | 内容 | 出口 |
| --- | --- | --- |
| M1（1 周） | PR-1 + PR-7 | 管理面可用、升级可信 |
| M2（2 周） | PR-2 + PR-3 | 新工作区开箱即用、知识卡闭环可测 |
| M3（2-3 周） | PR-4 + PR-6 | DSC 判据干净、技能面补全 |
| M4（2 周） | PR-5 + PR-8 | 工具面扩展、验证面达标 → **v2.7.0 GA** |

发布节奏：每 PR 独立发版（2.7.x 递增），M4 合并为 v2.7.0 GA；发布门沿用 2.6.x：selftest/golden/pm-research/seed/verify×4/dist:win/安装冒烟/三案例数值对比。

## 5. 需要用户提供/决策的输入

1. **DMA 原厂导出样本** 1–2 份（Netzsch `.dm8d` 或 TA 导出），供 PR-5。
2. **DSC 弱信号判定取舍**：PR-4 收紧后若个别体系 Tg/Tcc 被判「不可测」，以「报告不可测+人工指定」为准还是保留低置信值？（建议前者）
3. **签名与分发**：是否需要代码签名证书（Win SmartScreen）与自动更新通道策略（GitHub Releases 不变）。
4. **知识卡评审权限**：approve 是否仅 reviewer，或允许 physicist 自助 approve（默认仅 reviewer，建议保持）。
5. （可选）NMR/绝对热焓原始数据，用于 P3 立项。

## 6. 风险与回滚

- **PR-4 误伤真信号**：以 golden+3 数据集数值漂移为门，超限即回滚判据参数（保留 `dscTransitionGate` 配置开关）。
- **PR-1 vendor 改动**：遵循 pm3 打包三方 cmp 一致流程；失败回滚 tgz。
- **PR-2 域初始化**：注册表写入走既有状态机（unique temp + wx flag），失败不阻塞会话。
- **全局**：每个 PR 保持「兼容模式行为零覆盖」「Agent 不拥有事实写入权」。

## 7. 执行状态（2026-12-12）

| PR | 状态 | 提交 |
| --- | --- | --- |
| PR-1 | 完成（0.3.0-pm3） | `3fd8f0646f` |
| PR-2 | 完成（kb-rag 1.6.8-pm3） | `56370db277` + banner `9f8cea163a` |
| PR-3 | 完成 | `bf041e7405` |
| PR-4 | 完成 | `8d7268d6f3` |
| PR-5 | 完成 | `e5df5f59b4` + `8f00840234` |
| PR-6 | 完成 | `3dec0b2d75` |
| PR-7 | 完成 | `12b3bfa4ec` |
| PR-8 | 完成（FTIR/SAXS 数据缺口、token 面板保留为边界） | `1cbb81e596` |

验收记录：`docs/polymechanism/acceptance/2026-12-12-production-2.7.0.md`。

---

*本计划基于 2.6.4 实机审计（48 工具 health、KB 11/11 vectors、Agent&Skill 路由超时、知识卡 2/0、28 项目 213 证据）编写；所有 PR 均可由独立 Agent 按「文件清单+测试+验收」执行。*
