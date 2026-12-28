---
type: paradigm
title: "数据准入清单先行：先对齐数据，再谈机理"
summary: "开工机理/数据分析前，先向人类确认并整理数据清单（实验矩阵、响应列与单位、重复与标准差、缺失项、工艺上下文）；缺一项就列出、一次问清，不得猜、不得补造。"
whenToUse: "接到一批新的实验/检测数据，准备做任何解释性分析（机理、动力学、构效关系）之前"
steps: ["列实验矩阵：正交/析因设计的条件列，每行一个实验条件", "列响应列：每种检测一列，写明单位与计算方法", "确认重复次数；有重复时必须有标准差列", "登记缺失：没做的条件、没测的检测、仪器限制、待补实验", "收集工艺上下文：热历史、拉伸路径、退火/热定型、样品厚度", "输出 data-inventory 给人类确认，有缺口直接问"]
heuristics: ["可能改变机理变量的条件都必须拿到", "人类只提供数据与实验过程，机理推导由智能体主导"]
pitfalls: ["拿到数据直接拟合，没有先核对单位、重复与缺失", "缺失条件自行假设而不向人类确认"]
checks: ["data-inventory 已输出并得到确认", "每个响应都有单位与计算方法", "缺口清单已一次问清"]
tags: ["builtin", "methodology", "data"]
domains: []
scope: global
confidence: 0.85
sourceRefs: [{"kind":"builtin","ref":"skills/mechanism-discovery/SKILL.md","title":"mechanism-discovery"}]
status: active
---
来源：PolyMechanism Studio 内置技能 `mechanism-discovery` §0。
