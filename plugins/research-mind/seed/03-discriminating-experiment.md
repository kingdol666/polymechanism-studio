---
type: paradigm
title: "判别实验设计四要素与最大信息量原则"
summary: "为区分竞争机理设计实验/仿真时写全四要素（design、observable、expectedIfTrue、expectedIfFalse），选使两个预期差异最大的工况点，一次只动一个变量，判别数据至少 3 次独立重复。"
whenToUse: "假设已提出，需要设计能区分竞争机理的实验或仿真扫描时"
steps: ["design：写清操作变量、固定变量、测量点", "observable：确定判别观测量（必须已有测量或仿真手段）", "expectedIfTrue / expectedIfFalse：写出两个假设下互斥的预期方向或区间", "用 pm_sim_* 扫描或机理预测差定位信息量最大的工况点", "扫掠范围跨过两个假设的适用边界；判别数据不少于 3 次独立测量并报告均值±SD"]
heuristics: ["最大信息量：选两个 expected 差异最大的工况点", "一次只动一个变量；斜拉体系至少固定 (T, rate) 之一", "真实实验补充：样品含水状态统一，厚度/双折射同步测，方位扫描存原始文件"]
pitfalls: ["expectedIfTrue 与 expectedIfFalse 不互斥，测了也无法判别", "观测量没有现成测量手段"]
checks: ["四要素已写进假设记录（pm_hypothesis_propose.testDesign）", "工况窗口写明", "结果按 pm_evidence_record（kind=experiment，附原始数据 artifactPath）登记"]
tags: ["builtin", "methodology", "experiment-design"]
domains: []
scope: global
confidence: 0.85
sourceRefs: [{"kind":"builtin","ref":"skills/experiment-design/SKILL.md","title":"experiment-design"}]
status: active
---
来源：PolyMechanism Studio 内置技能 `experiment-design`。
