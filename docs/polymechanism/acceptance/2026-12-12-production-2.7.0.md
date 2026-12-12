# 验收：PolyMechanism Studio 2.7.0 生产级增强（八 PR 合并）

日期：2026-12-12
基线：2.6.4 → 2.7.0
计划：`docs/polymechanism/plans/2026-12-12-production-enhancement-plan.md`

## 1. 交付范围（按 PR）

| PR | 提交 | 内容 | 关键证据 |
| --- | --- | --- | --- |
| PR-1 | `3fd8f0646f` | dsh-agent-skill 0.3.0-pm3：`/state` 分段超时（agents 1s / skills·models·sessions 2.5s / titles 1.2s）、标题扫描 200→40、页面 20s 超时+重试；返回 `degraded/timings` | headless profile `/state` 25ms；构建门禁新增 state 路由冒烟 |
| PR-2 | `56370db277` | kb-rag 1.6.8-pm3：`docs.tags`（schema v6）、`filters.tags` 精确匹配、`pm_kb_note` tags/kbRoot/projectId（笔记→中性弱证据）、`domain_bootstrap` + 文献页「初始化领域」/批量入库、literature 专家 `pm_evidence_record` | 冒烟：tags 落库 + filters.tags 精确命中；domain-router 23 tests |
| PR-3 | `bf041e7405` | 知识卡 `links/projectId/domain`；approve 自动写 `knowledge-cards/` 并 `kb_ingest`（标签可检索）；工作台显示来源项目/证据数/KB 归档状态；chief-route 收尾协议 | 3 个新单测；工作台渲染字段 |
| PR-4 | `8d7268d6f3` | DSC：二次基线+logistic Tg 拟合（幅度/中点偏移/窄凸曲率门），冷结晶必须早于熔融 onset 5 °C | PLA/phSQ 伪 Tg/Tcc 清零；golden 15/15；selftest 新增 2 负例 |
| PR-5 | `e5df5f59b4`+`8f00840234` | DMA 原厂导入（Netzsch/TA TXT，GPa/kPa/Pa→MPa，tanδ 列）、xlsx 安全读取（拒 DTD/实体，页签记录）、`.dm8d` 明确要求 ASCII 导出；`pm_nucleation_analyze`（G+SE/R²/p、N/dN/dt、异相成核/生长主导/混合/缺 N 不可判别） | selftest 新增 4 项；golden +5（TGA×3、DMA×2） |
| PR-6 | `3dec0b2d75` | 新技能 `dma-analysis`、`kinetics-analysis`、`knowledge-curation`；seed 增补 + `UPGRADE_SKILLS_270`（skills-only 幂等升级） | seed 18 tests；skills 目录 27 |
| PR-7 | `12b3bfa4ec` | 更新器手动检查不再复用启动缓存（每次重新请求 latest）；`scripts/release-check.mjs` 一条链验证/发布（SHA、notes、tag、gh release、digest/latest 回读）；签名规划文档 | `updates.spec` 34 tests（含新增陈旧缓存回归）；对 2.6.4 实包 dry-run SHA 与已发布 digest 一致 |
| PR-8 | `1cbb81e596` | golden 15 项（+PLA/phSQ TGA×3、DMA×2）；`scripts/nightly-smoke.mjs`（selftest+golden+pm-research，JSON 报告） | nightly PASS；SOURCES 覆盖率诚实更新 |

## 2. 质量门（合并后）

- 引擎 selftest：**67/67**。
- 金标准：**15/15**。
- pm-research：**19 文件 / 67 tests**（含 2 个 e2e；OpenAlex 503 时按设计跳过）。
- desktop 全量单测：1963 tests，PR 相关 **124/124**；其余 30 个失败集中在未改动的平台相关套件（module-resolution 的 `file:///profiles/...` 仅 POSIX、Linux artifacts chmod、compatibility shell 原生 bounds 等），为 **Windows 环境基线**，与本次改动文件无关（这些文件本轮零改动）。
- `verify:profile` / `verify:research` / `verify:literature` / `verify:agent-team`：全过。
  - `verify:research` 在专用 `KB_RAG_PYTHON`（kb-rag-venv）下：**vectors 1/1、embedding=BAAI/bge-small-zh-v1.5、vectors_missing=0**；`filters.tags`/`kb_note` 全过。
  - `verify:agent-team`：六 preset 委派矩阵 + characterization 33 工具（含 nucleation）+ 真实链路通过。
- `scripts/nightly-smoke.mjs`：PASS（67/67 + 15/15 + 19 test files）。

## 3. 实机验收（2.7.0 安装版，2026-12-12）

安装方式：静默 NSIS（`//S`），覆盖 2.6.4；CDP 9335 驱动验证（`.omc/real-demo/verify-270-install.mjs`），**14/14 PASS**：

| 检查 | 结果 |
| --- | --- |
| 安装版本 | 2.7.0（resources/app/package.json） |
| `/pm/health` | ok，**49 工具**（含新 `pm_nucleation_analyze`） |
| Agent & Skill `/state` | **200，1506 ms**（2.6.4 上为永久挂起）；5 专家齐全；`degraded` 仅 `titles`（518 会话日志的装饰段，按设计降级），agents/skills 无降级 |
| Agent & Skill 页面 | 离开「正在读取…」，渲染 5 专家列表与工具白名单编辑入口 |
| seed 自动升级 | physicist 34 工具 / 13 技能（+nucleation、+dma/kinetics/knowledge-curation）；literature 40 工具（+`pm_evidence_record`、+`domain_bootstrap`） |
| 文献页 | ga-6curve 工作区无领域注册 → 正确显示「初始化领域」按钮（D3 场景闭环；有域工作区显示批量入库面板） |
| 安装版引擎 DSC 复测（PLA/phSQ 论文数据） | 0-5phSQ/2phSQ：伪 Tg 80.92 → **null**、伪 Tcc 164.92 → **null**；PLA：Tg 64.07 / Tcc 94.93 / Tm 179.93 / Xc 4.95；5phSQ：Tg 64.59 / Tcc 90.93 —— 与仓库引擎逐位一致 |

更新器手动检查：2.7.0 安装后首次启动即无可用更新提示（版本持平）；陈旧缓存回归由 `updates.spec`（34 tests）覆盖。

## 4. 已知边界（诚实）

- **FTIR/SAXS 金标准仍为 0 篇真实论文**：没有新增可提交的 CC-BY 数据集；harness 已就绪，补数据即可加条目（计划 §5 已列为用户输入项）。
- **token 预算面板未实现**：`ctx_budget` / `ctx_budget_tools` 工具可用（agent-team 冒烟覆盖），但工作台未新增可视化面板；需帧感知的 session 日志读取 + 客户端卡片，列为 v2.7.x 后续。
- 桌面全量单测中的 30 个平台相关失败为环境基线（见 §2），不掩盖也不冒充通过。
- `pm_dma_analyze` 的 tanδ 取峰仍是全局峰；PLA 等高温流动伪峰需调用方用 `plateauRangeC` 或外部截窗（技能已写明），引擎未内置 tanδ 窗口。
