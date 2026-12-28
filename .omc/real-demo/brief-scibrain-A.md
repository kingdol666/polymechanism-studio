【SciBrain 实机验收 · 会话 A】PLA 的 DSC 分析与假设推进

工作区：D:/pm-acceptance/ga-6curve-2026-12-03（domain: pla-phsq）。不要读取旧的 analysis*/ 目录。

数据：data/dsc_PLA_AM_h2.csv（DSC 第二次升温，两列：温度、热流）。

请完成：
1. 新建项目，标题含 SCIBRAIN-A，domain 用 pla-phsq。
2. 用 pm_dsc_analyze 分析该曲线。先自己判断热流列的单位（看列名与数值量级，不要凭空假设），给出 Tg、Tm、ΔHm 与结晶度（PLA）；写明你对单位、样品质量、升温速率的假设。登记证据。
3. 提出两个关于「结晶度 / 热历史」的竞争假设并登记（pm_hypothesis_propose，写清判别实验四要素）；基于本次分析把可以判定的假设推进到合适状态（pm_hypothesis_transition），并用 pm_gate_check 核对。
4. 结束前：如果任务过程中出现过工具报错、门控拦截或你自己纠正过的做法，调用 mind_reflect() 查看大脑记录的学习信号，把可迁移的教训用 mind_learn(units, signalIds) 沉淀；如果参考了 SciBrain 提供的经验/范式，用 mind_apply 记录效果。
5. 最后用 5 行以内汇报：关键数值（带单位）、假设状态、你从 SciBrain 用到了什么（引用 id）、本次学到了什么。
