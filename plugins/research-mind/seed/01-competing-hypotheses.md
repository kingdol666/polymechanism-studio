---
type: paradigm
title: "竞争假设判别范式：先证伪，再结论"
summary: "用全部实测数据在科学合理的候选机理空间里做量化筛选，证伪到只剩一个能解释所有结果的机理；没有数据就没有机理，解释不了一部分数据就不是机理。"
whenToUse: "需要从多个可能机理中找出能解释全部实验结果的那一个，或现有解释与部分数据冲突、需要重新梳理机理时"
steps: ["整理数据准入清单：实验矩阵、响应列、重复与标准差、缺失项、工艺上下文，缺口一次问清", "生成至少 3 个覆盖不同物理图像的候选机理，每个写 rationale、对每个关键响应的定量预测（函数形式+系数符号+方向）与判别点", "把宽表整理成 tidy CSV，用 pm_mechanism_screen 逐机理逐响应做加权拟合与方向检验", "读 eliminated 的逐条淘汰原因（拟合差/方向反/未覆盖响应），不用文字软化淘汰结论", "对存活的 2 个以上机理看 discriminators / nextExperiments，设计判别实验；数据回来后再筛，直到只剩一个 explainsAll=true"]
heuristics: ["至少 3 个候选，覆盖不同物理图像；允许并列机制组合（A+B）", "每个候选必须覆盖全部 requiredResponses，缺一个响应即判未解释", "若所有候选都被淘汰，说明假设空间不完整：回到文献/机理图补机理，禁止选最不差的交差"]
pitfalls: ["只证己不证他：没有显式排除竞争假设就下结论", "让机理筛选直接吃谱图而不是先折算成每条件的标量响应", "淘汰原因用文字软化，而不是给出 R²/方向/覆盖的量化原因"]
checks: ["数据准入清单齐全且缺口已向人类提出", "每个候选都有 rationale 与量化预测（形式+符号+方向）", "所有关键响应都在 requiredResponses 中且被存活机理覆盖", "判别实验建议具体到条件、检测项与判别逻辑"]
tags: ["builtin", "methodology", "mechanism", "hypothesis"]
domains: []
scope: global
confidence: 0.85
sourceRefs: [{"kind":"builtin","ref":"skills/mechanism-discovery/SKILL.md","title":"mechanism-discovery"}]
status: active
---
来源：PolyMechanism Studio 内置技能 `mechanism-discovery` §2–§4（已验证方法论）。
在 `pm_hypothesis_propose` 登记每个候选（写清判别实验四要素），进入状态机管理。
