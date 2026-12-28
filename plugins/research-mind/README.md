# dsh-research-mind — SciBrain（科学大脑）

PolyMechanism Studio 专家智能体的**学习大脑**。它在专家执行科研任务的过程中自动学习：捕获工具失败与纠错、门控拦截、假设判定、QC 告警和用户纠正；把可迁移的教训沉淀为**人类可编辑的知识网络**（范式 · 经验 · 知识 · 技能 · 来源）；遇到同类任务自动联想运用；被实践检验后强化或修正；并把成熟的范式凝练为可注册的 Skill。

- 产品名：**SciBrain**。技术标识符保持稳定：包 `dsh-research-mind`、工具 `mind_*`、技能 `research-mind`、API `/api/pm-mind/*`。
- 设计文档：`docs/polymechanism/13-研究心智知识网络设计.md`（§12 SciBrain 学习闭环）
- 数据位置：`<DSH_HOME>/research-mind/`（默认 `~/.pmstudio/research-mind/`；`config.dataDir` 可覆盖）
- 配置：`autoReflect`（默认 true，顶层 Agent 空闲 4 s 后若仍有未复盘信号则后台巩固）、`associate`（默认 true，回合开始自动联想）
- 授权：`mind_*` 工具不接受 `preset` / `actor` 参数——调用者身份只来自运行时归属（preset 注册表 → session header），审计署名固定为 `preset:<id>`

## 六个回路

| 回路 | 机制 | 产物 |
| --- | --- | --- |
| 经历捕获 | `tools/result` → 信号提取器（纯函数） | `episodes/<sessionId>.jsonl` |
| 自动学习 | 工具「失败→改参成功」/ 权限拒绝 → `experience`（candidate，`scibrain:auto`，去重合并） | vault 节点 |
| 复盘巩固 | `mind_reflect` → `mind_learn(units, signalIds)`；顶层 Agent 空闲后后台一次受限 LLM 提炼（`scibrain:reflect`；答案被截断时只取已闭合的单元） | vault 节点 + 信号标记已复盘 |
| 自动联想 | `agent/pre-step` 注入相关经验；`systemPrompt.context` 常驻思维结构 + 复盘提醒 | 模型可见上下文 |
| 强化/修正 | `mind_apply` helped/harmful；自动经验重复出现提升置信度 | usage 日志 |
| 凝练 | `mind_synthesize` / 面板 | `exports/skills/<slug>/SKILL.md` + 运行时技能 |

- Host 工具：`mind_source`、`mind_learn`、`mind_recall`、`mind_reflect`、`mind_get`、`mind_apply`、`mind_update`、`mind_review`、`mind_synthesize`、`mind_stats`
- HTTP API：`/api/pm-mind/overview|units|unit|update|review|synthesize|graph|episodes|episode`
- 客户端面板：侧栏「SciBrain」（`pm-mind`），含「学习轨迹」标签
- 先验知识：`seed/*.md`（取自仓库已验证的方法论技能），首次启动且 vault 为空时导入一次（`.seeded-v1` 标记）

## 目录

```
vault/{sources,paradigms,experiences,concepts,skills}/<ID>.md   人可编辑的 Markdown + frontmatter（真相源）
episodes/<sessionId>.jsonl                                       学习信号（append-only；复盘状态原子重写）
exports/skills/<slug>/SKILL.md                                   仅 active skill 导出；approve 后注册进运行时技能目录
history.jsonl                                                    审计日志（create/update/review/apply/publish）
usage.jsonl                                                      应用与反馈日志（append-only）
seeded marker: .seeded-v1
```

## 源码

| 文件 | 职责 |
| --- | --- |
| `types.ts` `frontmatter.ts` `vault.ts` | 领域模型、Markdown frontmatter、原子 vault |
| `search.ts` | 词法召回 + 一跳图扩展 + 回合开始联想（`associateUnits`） |
| `signals.ts` `episodes.ts` `capture.ts` | 学习信号提取、episode 存储、捕获回路与程序性经验自动入库 |
| `consolidate.ts` | 睡眠巩固：一次受限的后台 LLM 提炼 |
| `runtime.ts` `message-source.ts` | Host 接线：`tools/result`、`agent/pre-step`、`agent/status`、`agent/request`、`systemPrompt.context` |
| `seed.ts` + `seed/*.md` | 先验知识种子 |
| `service.ts` `tools.ts` `routes.ts` `permissions.ts` | 服务层、`mind_*` 工具、HTTP 路由、preset 权限矩阵 |
| `skill-bridge.ts` `synthesize.ts` | 已发布技能的导出与注册同步 |

## 开发

```bash
corepack yarn workspace dsh-research-mind test
corepack yarn workspace dsh-research-mind typecheck
corepack yarn workspace dsh-research-mind build
```
