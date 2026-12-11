# PolyMechanism Studio 2.6.3

发布日期：2026-12-11　|　上一版本：v2.6.2（2026-12-09）

## 修复

### 侧栏「新会话」按钮样式跳变（P1，用户实机报告）

**现象**：新会话按钮在悬停/侧栏重渲染时反复跳变，疑似两套样式互相打架。

**根因（实机 DOM 取证）**：
1. 上游在 hover 时整体替换按钮内部结构——空闲态只渲染 `newSessionLabel`，悬停态换成 `newSessionLabelMask` + `newSessionContent` + `newSessionShortcut`（Ctrl+Alt+N 芯片）；
2. 这些内部节点带 `transition: all`，结构交换被动画化（mask 宽度/渐变 + 芯片淡入），任何侧栏重渲染都会重放这段动画 → 表现为持续跳变；
3. 我们此前只把按钮本体的 `transition` 关了，未覆盖内部节点；同时自写的 `margin: 4px 14px 12px` 与上游更高优先级的 margin 规则竞争（计算值 0/2/12 说明我们的规则输了），属样式竞争点。

**修复**：
- 按钮本体及其全部后代节点 `transition/animation: none !important`——结构交换瞬时完成，不再产生动画帧；
- 悬停态的快捷键芯片在 PM 皮肤内 `display: none !important`——空闲/悬停两态渲染像素级一致（live 验证 SHA-1 帧差：仅剩预期的 hover 底色变化，无中间帧）；
- 删除与上游竞争的 margin 规则，单一来源；
- 样式表安装保持单例（按 id 幂等，实机仅 1 个 `<style>`），新增回归测试锁定"单例 + 内部过渡冻结 + 芯片隐藏"。

### 文献检索主源降级（可靠性）

OpenAlex 故障（5xx）时 `pm_literature_search` 原会直接失败。现在自动降级 Crossref 并在响应中返回 `fallback: {from, reason}`；现场 e2e 对外部降级诚实跳过而非误报回归。

## 质量门

- 引擎 selftest **58/58**；金标准 **10/10**；pm-research **59/59**；domain-router **20/20**；desktop seed/package/client/skills **84/84**；typecheck 0。
- `verify:profile` / `verify:loader` / `verify:research` / `verify:agent-team` 全部 EXIT=0（含真实 Host：六专家委派矩阵、工具隔离、KB ingest/search/rag、文献项目隔离）。
- 科研全流程：数据分析（DSC/TGA/DMA/WAXS/SAXS/流变/拉伸）、机理筛选与竞争假设、证据链、知识库注入与检索、报告生成——2.6.1 实机验收 A-（有条件）结论继续有效。

## 安装包


| 门禁 | dist:win 全门禁：13 文件 **332 passed / 1 skipped**、installer verification passed |

| 项 | 值 |
| --- | --- |
| 文件 | `PolyMechanism-Studio-2.6.3-x64-Setup.exe` |
| 大小 | 384,497,485 B |
| SHA-256 | `e48a9888ee19e00fe35307e437470852695f4b00d4ca02bac2df667e75e4c08d` |
