---
name: waxs-indexing
description: WAXS 峰位候选晶型索引：q → d，匹配 PE/PP/PLA/PET/PA6 常见晶型，输出候选而非唯一相判定
whenToUse: 需要判断 WAXS 峰属于哪种晶型/多晶型，或比较退火前后峰数/峰位比时
metadata:
  domain: characterization
  version: 1
---

# WAXS 峰位候选索引

## 输入

- 先用 `pm_saxs_pro`（op=peaks，qUnit=nm^-1，qcKind=waxs）得到峰位 q（nm⁻¹）。
- 把 q 列表交给 `pm_waxs_index`；可给 `polymer` 提示（pe/pp/pla/pet/pa6），否则会在内置晶型表中排序候选。

## 输出怎么读

- `candidates[].matched`：观测峰与参考 (hkl, q_ref) 的配对；`deltaNmInv` 越小越可信。
- `confidence`：匹配 ≥3 峰才是 `medium`；只有 2 峰时固定 `low/ambiguous`，不要据此下唯一相结论。
- `adjacentQRatios`：相邻峰 q 比。PE 正交晶 (110)/(200) 的 q 比约 1.111；双峰出现时优先看这个比值。
- `unmatchedQNmInv`：未匹配峰；可能是另一晶型、取向/应变位移或杂质。

## 判定纪律

1. 只有 2 个峰 → 只能说“与某晶型候选一致”，不能说“确定为某晶型”。
2. 至少 3 个峰且 hkl 自洽，才可写“候选晶型，confidence medium”。
3. 相变（六方→正交）需要：全 q 范围峰位、双峰面积比、温度/时间序列，最好再加 SAXS 长周期或 NMR；缺一项就标 HYPOTHESIS。
4. 峰位随退火/应变漂移 1–2% 是常见的，不要把 0.5 nm⁻¹ 的差异直接判成新相。

## 自检清单

- [ ] q 单位 nm⁻¹，且 q 范围覆盖至少 3 个峰
- [ ] 报告里写了 tolerance 与 matched/unmatched
- [ ] 没有把 low/ambiguous 写成确定相
- [ ] 相变结论有独立证据（峰数、面积比、时间序列）

## 报告输出

把 matched 表、q 比、候选 confidence 与未匹配峰写进 `pm_analysis_report`；结论用“候选/一致/未排除”，不用“证明”。
