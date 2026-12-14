# PolyMechanism Studio 2.7.1

基于 2.7.0 双模型真实科研验收（PLA/phSQ，DOI 10.1007/s10853-024-10328-w）实测发现的缺陷修复版。

安装包：`PolyMechanism-Studio-2.7.1-x64-Setup.exe`，384,643,268 bytes
SHA-256：`9af652adae65ceebc88060f9b1ad3439130249352329394c290f164690c9a4df`

## 修复（两轮真实作业实测命中）

- **仪器导入（T1/T2/T3）**：引号包裹的 `##` 表头（Zenodo/Mendeley 再导出）不再误判为 generic 导致 QC 崩溃；`##Temp;Time;Mass;DTG` 型 TGA 正确路由 TGA 导入器（不再把 Time 当热流）；Netzsch `Damping Factor` 识别为 tanδ 别名。
- **机理筛选（T7）**：`pm_mechanism_screen` 的 `coefficient_signs` 接受对象/列表两种写法（`"name>0"`），无名称条目给出可读告警而非 AttributeError。
- **科学门（T5）**：纯否证（`to=refuted`）不再要求声明被排除竞争者——否证由反驳假设自身的证据成立；正向结论仍强制 G-COMPETE。
- **项目域（T4）**：`pm_project_create` 接受工作区已注册的任意领域 id（如 `pla-phsq`），注册表非空时拒绝未注册 id 并列出可用项；项目域与领域注册表统一，不再被迫落到 generic-polymer。
- **记忆审计（T4 附带）**：cognition engine 0.14.0-pm5 —— `cognition_recall` 支持 `memoryId` 按 id 直读（语义 Top-K 不保证旧条目可召回）；`domain_recall` 透传并允许省略 query。
- **DMA 峰窗**：`pm_dma_analyze` 新增 `tanDeltaPeakRangeC`，把 tanδ 峰搜索限定在固态区间，避免 E′ 塌陷后 tanδ=E″/E′ 发散伪峰（PLA 114 °C/7.4 vs Tm 178 °C）被当成 Tg；全局峰仍随结果返回（`tanDeltaGlobalPeakC`）供审计。
- **证据账本（T17）**：`pm_evidence_query` 支持 `limit`/`offset`/`ids` 分页与按 id 读取，大账本可绕过模型传输层的单响应截断。
- **打包（T14）**：`science/browser/pm_browser_fetch.mjs` 随三平台安装包分发，文献浏览器取 PDF 不再报 BROWSER_UNAVAILABLE。

## 验收

- 引擎 selftest 71/71、golden 15/15、pm-core 32/32、pm-research 20 文件 / 69 tests、domain-router 23/23。
- verify:research / verify:profile / verify:agent-team / nightly smoke 通过。
- 2.7.0 双模型真实作业（deepseek-flash-2 与 qwen-flash 独立完成同一 14 步 PLA/phSQ 科研任务）核心数值逐位一致（G、DMA Tg、Td/t½ 与论文偏差 ≤2.7%），两轮均以 `VERDICT: PARTIAL` 收尾；缺陷清单见 `docs/polymechanism/acceptance/2026-12-14-real-science-2.7.0.md`。

## 说明

- `pm_evidence_record` 不向 polymer-scientist（chief）开放属既有设计：chief 的分析工具以 `record=true` 自动登记工具产出证据，agent 无自由文本事实写入权。
- KB 向量检索依赖启动环境的 `KB_RAG_PYTHON` 指向 kb-rag venv；正常启动（注册表环境）即生效，无需配置。
