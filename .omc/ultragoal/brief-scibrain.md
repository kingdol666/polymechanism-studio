# SciBrain（科学家大脑）— 学习闭环补全 + ustc 实机验证（2026-12-28）

目标：把 Research Mind 插件升级为 SciBrain：让六专家科研智能体在执行任务过程中**自动捕获学习信号 → 复盘沉淀 → 自动联想运用 → 强化/修正 → 凝练为技能**，
形成"像科学家一样在探索与实践中积累经验并用于实践"的知识网络大脑；并用应用内 ustc 模型（provider ustc / qwen-flash）跑通真实案例，验证能否正确投入使用并真实产生效果。

## 现状（起点）
- 已有：dsh-research-mind 插件（5 类节点 source/paradigm/experience/concept/skill、candidate→active 状态机、Markdown vault、9 个 mind_* 工具、/api/pm-mind 路由、
  桌面面板、技能凝练发布、usage 反馈、词法召回）；34 单测；六专家 persona/白名单/技能已接入。
- 缺口：学习全靠 Agent 自觉调用 mind_learn；大脑不会自动"记住经历"；没有自动联想；没有复盘与信号级溯源；用户可见名称仍是"研究心智"。
- 约束事实：pm-research 不发事件，结果只以工具信封出现（{ok:true,data} / {ok:false,error{code,message,hint,detail}}）；实机会话日志为 session.v4.jsonl.zstd。

## 本轮要交付
1. 设计定稿：docs 13 增补 SciBrain 学习闭环架构（经历捕获 → 复盘巩固 → 自动联想 → 强化 → 凝练），与证据账本/知识卡/领域记忆的分工不变（经验不是证据）。
2. 经历自动捕获：工具报错与纠错（失败→重试成功）、门控拦截、假设 supported/refuted、QC WARN/FAIL、经验被判 harmful、用户纠正线索 → 按会话写入 episode trace（append-only）。
3. 复盘与联想：mind_reflect 输出未复盘信号摘要；mind_learn(signalIds) 建立经验←信号溯源并标记已复盘；工具纠错类信号自动生成程序性经验（candidate，去重合并）；
   回合开始自动联想注入相关经验与未复盘提醒；先验知识种子（来自仓库已验证方法论技能，author=scibrain:seed）。
4. 产品化：用户可见名称统一 SciBrain（包名/工具名/技能 id/API 路径保持稳定以免破坏已持久化 profile）；面板新增学习轨迹与学习统计；verify 脚本与测试同步；desktop build 通过。
5. 实机：会话 A（ustc 模型，真实科研任务，产生学习）→ 会话 B（同类新任务，验证联想与运用）；取 vault/episode/usage/会话日志证据与截图；写验收文档。
6. 质量门：ai-slop-cleaner + 全量回归 + code-review。

## AGENT.md 红线
不改 deepseek-harness/ 子模块与 vendor 运行时包；领域层零 DSH 依赖；Agent 无事实写权（经验≠证据）；兼容模式行为零覆盖；密钥不入库；产品名只来自产品标识常量；双语文案只在文案模块；新用户可见行为必须有测试。
