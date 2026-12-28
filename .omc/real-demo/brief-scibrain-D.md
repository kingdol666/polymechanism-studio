【SciBrain 实机验收 · 会话 D（2.8.0 最终版）】DSC 分析 + 假设/机理查询 + 复盘沉淀

工作区：D:/pm-acceptance/ga-6curve-2026-12-03（domain: pla-phsq）。不要读取旧的 analysis*/ 目录。

请完成：
1. 新建项目，标题含 SCIBRAIN-D，domain 用 pla-phsq。
2. 用 pm_dsc_analyze 分析 data/dsc_PLA_AM_h2.csv（PLA 第二次升温 DSC；热流单位 mW/mg，需给 sampleMassMg 与升温速率），自动登记证据；给出 Tg、Tm、ΔHm、ΔHcc、Xc（带单位）。
3. 提出一个假设（pm_hypothesis_propose）：「PLA AM 二次升温的熔融峰主要来自本次升温的冷结晶（ΔHcc/ΔHm≈1）」，按状态机合法链（不跳步）把它推进到 conditional；如被门控拦截，修正后重试一次并在汇报里说明。
4. 用 pm_mechanism_propose_edge 登记一条机理边（from="crystallinity", to="Tg", relation="decreases", applicability="candidate"），再用 pm_mechanism_query(anchors=["crystallinity"]) 查询，确认能返回这条边。
5. 用 pm_hypothesis_query 核对本项目的假设终态。
6. 结束前调用 mind_reflect() 查看学习信号；用到 SciBrain 的经验/范式则 mind_apply(outcome="helped")；把可迁移的教训用 mind_learn(units, signalIds=...) 沉淀。
7. 最后 5 行以内汇报：关键数值（带单位）、假设终态、机理查询是否看到刚建的边、是否用到了 SciBrain 经验（引用 id）。
