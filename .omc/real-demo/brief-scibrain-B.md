【SciBrain 实机验收 · 会话 B】同类 DSC 任务：复用经验 + 判别实验设计

工作区：D:/pm-acceptance/ga-6curve-2026-12-03（domain: pla-phsq）。不要读取旧的 analysis*/ 目录。

数据：data/dsc_PLA_AM_h2.csv（DSC 第二次升温）。

请完成：
1. 新建项目，标题含 SCIBRAIN-B，domain 用 pla-phsq。
2. 用 delegate_agent 把 DSC 分析委派给表征专家（characterization）完成：给出 Tg、Tm、ΔHm 与结晶度（PLA），登记证据。参数由专家自己决定。
3. 用 pm_experiment_plan 为「升温速率对 Tm 的影响」设计一个判别实验（至少 3 个速率水平，每组 n≥3）。
4. 结束前调用 mind_reflect() 检查本会话的学习信号并按需沉淀；如果用到了 SciBrain 的经验/范式，用 mind_apply 记录效果（确有帮助标 outcome="helped"）。
5. 最后用 5 行以内汇报：关键数值（带单位）、实验设计要点，并明确说明本次是否用到了之前会话沉淀到 SciBrain 的经验（引用 id；没有就写没有）。
