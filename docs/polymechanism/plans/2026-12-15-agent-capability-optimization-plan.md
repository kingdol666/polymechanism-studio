# PolyMechanism Studio 智能体能力优化计划（2026-12-15 审稿复现实测驱动）

日期：2026-12-15
基线：**2.7.1**（+ UI 增强，dev 构建实测；qwen-flash，49 工具）
依据：`docs/polymechanism/acceptance/2026-12-15-referee-audit.md`（实机作业 `PR-32-be79`，133 次工具调用，33 条证据，独立基线 `.omc/real-demo/referee-baseline.json`）
定位：按 P0/P1/P2 分级、可拆 PR 执行的完整修复计划；目标是让「机理分析、数据处理、何时调用合适工具」达到可信且高效的科研投产水平。

---

## 1. 优先级定义

- **P0（正确性/可信度，下一版必须修）**：会产生错误科学结论或错误判词，或对核心任务给出假 GAP。
- **P1（真实作业主路径摩擦，显著影响成功率/效率）**：任务能做但绕路、重复失败、口径不一致或需人工/子代理补救。
- **P2（体验/一致性/工程整洁）**：让工具调用更少、更省 token、更不易重复犯错。

---

## 2. P0 — 必须修复（正确性）

### P0-1 等温结晶 Avrami/t½ 工具缺口与 ISO `Integral(%)` 被忽略（本轮 Q1 假 GAP 根因）

- **实测证据**：agent EV-27-38b4 声称「5 个 ISO 文件上升支全部缺失 → 真 t½ 与 Avrami n/K 不可导出」，报告 Q1 判 GAP；实际 raw `DSC_*_ISO_135oC.txt` 的 `Integral(4, BL-linear, …,min)/%` 列完整 0→100%：
  - 有效点数：PLA 171 / 0.5phSQ 173 / 1phSQ 172 / 2phSQ 78 / 5phSQ 43；
  - 独立基线（`avrami_fit`, fit 0.05–0.8）t½ = **35.71 / 13.75 / 11.28 / 9.17 / 7.33 min**（相对 PLA 加速 2.6×/3.2×/3.9×/4.9×），n = **2.147 / 2.373 / 2.317 / 2.384 / 2.471**，K = 4.88e-8…2.03e-7，R² 0.9990–0.99996；
  - 论文 Fig. 6：t½ 随 phSQ 含量增加而下降（历史 2.7.0 验收记录：论文 PLA t½=37 min，基线 35.71，上轮 qwen 36.66）→ 本轮相对上轮明显回退；
  - agent 自造代理「积分窗时长」85.8/86.7/86.8/38.8/21.2 min 把 0.5/1phSQ 误排到 ≈PLA（真 t½ 13.75/11.28）。
- **根因**：
  1. 现成工具链没有「等温 DSC 导出（Time/min, DSC, Integral%）→ t½/Avrami」的一键入口；`pm_sim_crystallization` 需要先手工构造 tidy CSV（time + crystallinity 列），agent 在 raw 中只看到首行即峰值的 DSC 列就断言无上升支，从未检查同表的 Integral 列（尽管它已把该列解析进 `import/dsc_iso_*_tidy.csv`，列名 `integral_pct`）。
  2. 缺少「写 GAP 前必须逐列核验可用信号/积分列」的规则；模型对仪器导出的 `Integral(%)`（仪器自动归一累积转化率）语义不熟。
- **代码位置**：`plugins/pm-research/src/tools-science.ts`（`pm_sim_crystallization` 定义，需查 `name: 'pm_sim_crystallization'`）；`science/src/pm_science/avrami.py`；`science/src/pm_science/cli.py` tool 分发表；`skills/` 科研技能（domain-routing / 相关 polymer 技能）。
- **修复方案**：
  1. 新增 `pm_isothermal_crystallization_analyze`（Host 工具 + science CLI 命令 `iso_crystallization`）：自动识别 `Time/min` 与列名含 `Integral`/`conversion`/`degree`/`X` 的列；校验 0→100% 单调性；计算 onset（首个 >0 点）、t½（50% 交点+插值）、Avrami n/K（默认 0.05–0.8，可配 fitMin/fitMax）、R²、有效点数；输出 `warnings`（如「热流曲线峰前被裁切；使用仪器 Integral 列，绝对 ΔHc 需另行核对」「积分窗由仪器设定：32.4–118.2 min」）；自动登记证据（走现有 claimSupport/polarity/strength/actor 通道）。
  2. 若不加新工具：至少扩展 `pm_sim_crystallization` 的参数支持 `integralColumn`/`columnMap` 并自动从 tidy CSV 识别 `integral_pct`；同时把 `pm_sim_crystallization` 描述改为明确「等温 DSC 的 Integral(%)/conversion 列可直接作为 crystallinityColumn，时间列 *min* 需换算为秒或按时长参数说明」。
  3. 技能/提示：写入「数据可用性审计清单」——写 GAP 前逐列打印 dtype/非空计数/min-max/单调性，并专项检查 Integral/Conversion/Q/ΔH 派生列；对等温 DSC 明确 `Integral(%)` 优先于原始热流峰。
  4. 判别证据：把 EV-27 的假 GAP 作为回归用例（fixture 指向 raw 5 个 ISO 文件，期望 t½/n 与基线误差 <2%）。
- **验收**：
  - CLI 与 Host 工具对 raw ISO 5 文件输出 t½ 35.7/13.8/11.3/9.2/7.3 min、n 2.15–2.47、R²>0.999；
  - 新技能下重跑 referee 场景 Q1 不再出现「t½/Avrami GAP」，报告 Q1 给出 t½ 倍数与 n/K；
  - 单测覆盖：列名变体（Integral/Integral(%)/conversion）、全空/部分空 Integral、非单调异常、峰前截断 warning。
- **估计**：M（1 PR，science 引擎 + Host 工具 + 技能 + 测试）。

### P0-2 `pm_mechanism_screen` 方向判词 bug + `coefficient_signs` 约定不一致

- **实测证据**（EV-23-5bd9 artifact `pm_mechanism_screen-2026-12-15T17-13-11-459Z.json`）：
  - H1 预测 `Xc up`，Spearman rho=+0.90 → 判 **`violated` / "direction contradicts"**；`Tc up` rho=+1.00 → **violated**；H1 `G flat` rho=0.30 → violated；
  - H3 预测 `T5% up`，rho=−0.80 → 判 **`ok` / "direction matches"**；
  - 即方向判词被系统性反转（`up`/`flat` 不可信，仅 `down` 偶然正确）；
  - agent 传入 `coefficient_signs:["+"]` 被忽略（warning `lacks a coefficient name; ignored`），符号约束未生效；tool schema 未说明 `coefficient_signs` 的合法形状与 `direction` 取值；
  - agent 报告 Q6 明确写「方向判词工具侧不一致，未采信」，靠人/Spearman 手工裁决。
- **根因**：`science/src/pm_science/mechanism_screen.py` `_direction_checks()` 中 `expected_positive = direction == "+"`：任何非 `"+"` 字符串（文档/实际调用使用的 `"up"/"down"/"flat"`）都被当作「期望负相关」；且 `flat` 被错误当作 negative 方向处理（`abs(rho)<min_rho` 仅在 `matched` 逻辑里，对 flat 无独立语义）。`coefficient_signs` 解析在 `mechanism_screen.py:417-437` 只接受带系数名的 `"name>0"`/对象；裸 `"+"` 无系数名被跳过且非致命。
- **代码位置**：`science/src/pm_science/mechanism_screen.py:486-505`（方向检查）、`:412-441`（coefficient_signs）；`plugins/pm-research/src/tools-science.ts:261-270`（schema 描述）。
- **修复方案**：
  1. 归一化 `direction`：接受 `+`/`"up"`/`"increase"`/`"positive"` 与 `-`/`"down"`/`"decrease"`/`"negative"` 与 `"flat"`/`"none"`/`"0"`；未知值抛 `INVALID_HYPOTHESES` 或逐条 `status:"invalid"` + warning；`flat` 语义 = `abs(rho) <= directionMinRho`（或 flat 带 tolerance），`up/down` 需 `rho` 同号且 `abs(rho) >= min_rho`。
  2. `coefficient_signs` 归一化接受三种合法写法并写进 schema/示例：`{"b1": ">0"}`（推荐）、`["b1>0"]`、对象列表 `[{"coefficient":"b1","sign":">"}]`；对无系数名的裸 `["+"]` 改为**报错**（`INVALID_HYPOTHESES: coefficient_signs entry '+' lacks coefficient name; use {"coef": ">0"} or ["coef>0"]`），不静默忽略；同时把 tool description 的 `predictions` 项写清 `direction: up|down|flat` 与 `coefficient_signs` 示例。
  3. 在工具输出中加 `directionChecks` 独立 section 并在 `ranking` 中显式说明是否采用方向判据；`warnings` 顶层汇总（当前 EV-23 顶层 warnings 为空而 hypothesis 内置 warnings 不醒目）。
  4. 回归测试：H1 up+rho=+0.9 → ok；H3 up+rho=-0.8 → violated；flat+rho=0.3 → ok；flat+rho=-0.8 → violated；`["+"]` 报错；`{"b1":">0"}` 生效；`["b1>0"]` 生效。
- **验收**：同一 referee EV-23 输入重跑，H1 三预测与 H3 预测判词方向正确；报告可引用 screen verdict 而不必人工宣布不采信；selftest 增补上述 6 用例。
- **估计**：S（science 引擎 40 行 + 测试；schema 描述 5 行）。

### P0-3 `pm_tga_analyze` 时间列默认按秒导致 DTG 幅值 60× 陷阱

- **实测证据**：EV-15 payload `conditions.timeUnit="s"`，而 agent 传 `timeColumn:"time_min"` 且 tidy CSV 列即 `time_min`；结果 `dtgPercentPerMin=1933.1`、`dtgPercentPerC=193.3`，raw DTG 峰幅值 −32.2 %/min、−3.2 %/°C → **恰好 60×**。agent 在报告 Q4 注明「工具 dtgPercentPerMin 有 60× 单位怪癖，以 raw DTG 列为准」。虽然 schema description 已写「默认 s；厂商按分钟导出时必须给 min」，真实调用仍踩中，且工具无自检。
- **根因**：`science/src/pm_science/tga.py:29` `time_unit: str = "s"` 默认；`cli.py:474` `time_unit=str(args.get("timeUnit","s"))`；`tga.py:123-126` 按 `time_unit` 乘 60；未从列名/数值推断，也未与仪器自带 DTG 列幅度交叉校验（若输入含 DTG 列）。
- **代码位置**：`science/src/pm_science/tga.py:29,45-46,121-130,154`；`science/src/pm_science/cli.py:474`；`plugins/pm-research/src/tools-science.ts:494-524`。
- **修复方案**：
  1. Host 侧 `pm_tga_analyze`：若未传 `timeUnit`，从 `timeColumn` 名称后缀/关键词推断（`*min*`/`minute` → min；`*sec*`/`*s` → s），仍无法判断则 `timeUnit` 设为必填或对 `timeUnit` 缺省返回显式警告；把推断值写入 `conditions.timeUnit` + `timeUnitInferred: true`。
  2. 引擎侧：若输入含正式 DTG 列（`%/min`），用其最大幅值与数值微分结果比较；比值≈60 时自动提示（或在 tga_analyze 输出 `dtgUnitCrossCheck`）；不要让 60× 的 `dtgPercentPerMin` 直接出现在 headline 字段，或按推断单位修正后返回。
  3. 示例/技能：在 TGA 工具描述与示例参数中默认带 `timeUnit:"min"`（本仓库 Netzsch 输出全为 `Time/min`）；将 `dtgPercentPerC` 同样随 `time_unit` 修正（现为 `per_min / heating_rate`，继承 60× 错误）。
- **验收**：用 `tga_PLA_tidy.csv`（time_min）不传 timeUnit 调用，`dtgPercentPerMin ≈ 32.2`（±2%），`conditions.timeUnit="min", timeUnitInferred=true`；传 `timeUnit:"s"` + 秒级 CSV 仍正确；单测覆盖推断/显式/自检 warning。
- **估计**：S–M（引擎+Host+测试）。

---

## 3. P1 — 真实作业主路径摩擦（效率与口径）

### P1-1 `pm_dsc_analyze` 自动积分窗偏差大 + 条件必需参数不前置校验

- **证据**：`pm_dsc_analyze` 对 PLA 二次升温自动窗 Xc=29.05%，而 agent 宽窗脚本 21.9%、论文 21.4%；5phSQ 工具 39.36% vs 宽窗 53.7% vs 论文 52.7%（偏差 −13.3 pp）；ΔHcc PLA 工具 22.09 vs 脚本 26.6 J/g。EV-10…14 与最终报告主口径不一致，报告不得不双列并标 ±4–8 pp 不确定度。另：5 次 `pm_dsc_analyze` 因缺 `sampleMassMg`（heat_flow_unit=mW/mg）同批失败（SCIENCE_TOOL_FAILED ×5），错误文本已说「requires sample_mass_mg」但 schema 未标为条件必需。
- **代码位置**：`plugins/pm-research/src/tools-science.ts:344-392`（schema/execute）；`science/src/pm_science/dsc.py:207-242`（单位/质量校验）、integration 相关函数（melting window/baseline 在 `dsc.py` 内部）。
- **修复方案**：
  1. `pm_dsc_analyze` 暴露并可覆写积分参数：`meltingWindowC:[lo,hi]`、`coldCrystallizationWindowC:[lo,hi]`、`baselineMode`/`baselineAnchorsC`、`integrationMethod`；输出 `windowsUsed` + `baselineUsed`（写进 result payload），使证据可复核。
  2. 当用户/模型未给窗口时，至少返回 `baselineSensitivity` 或双窗（auto vs wide default）Xc，或把自动窗默认调为与聚合物文献常用方法一致，并给 `warnings: "auto window Xc differs from fixed wide window by >5 pp"`。
  3. schema 中 `sampleMassMg`/`heatingRateCPerMin` 标注「当 heatFlowUnit ∈ {mW/mg, W/g} 或 deltaH0Jg 换算时必需」；execute 前 preflight 校验一次，返回带修复示例的错误，避免批处理 5 连败（工具错误可包含 `requiredExample` JSON）。
- **验收**：referee DSC 5 样用显式宽窗复现 Xc 21.9/47.8/46.7/50.8/53.7% 且 payload 记录窗口；auto 模式返回 warnings/双值；缺 mass 的首次错误信息包含可直接照抄的参数示例（`sampleMassMg: 5`）。
- **估计**：M。

### P1-2 证据记录工作流：`pm_evidence_record` 对 PI 拒绝 + hint 不可操作 + 自动证据

- **证据**：4 次 `pm_evidence_record` PERMISSION_DENIED（`preset polymer-scientist may not call pm_evidence_record`，hint 只给 `docs/polymechanism/09-API与工具契约.md §6`）；agent 最终用 `delegate_agent(characterization)` 补登 EV-25/26/27/28/33 等 6 条。与此同时，`pm_dsc_analyze`/`pm_dma_analyze`/`pm_tga_analyze`/`pm_data_qc`/`pm_literature_extract` 在带 `claimSupport/polarity/strength/actor` 时会自动登记证据（EV-1…24 多数由此而来，`recordedBy` 用 actor 或 preset）。
- **代码位置**：`plugins/pm-research/src/permissions.ts:6-11`（`pm_evidence_record` 白名单为 polymer-characterization/modeler/literature/physicist）；`plugins/pm-research/src/tools.ts:144-160`（authorize）；`plugins/pm-research/src/kb-ingest.ts:90-134`。
- **修复方案**：
  1. 方案 A（推荐）：允许 `polymer-scientist` 调用 `pm_evidence_record`（PI 对脚本派生数据/综合判断有登记需求），或仅允许登记 `sourceRef.type=file` + 带 `rationale` 的 PI 手记证据；保留 reviewer 只读/审。
  2. 方案 B（若坚持权限分离）：把错误 hint 改成可操作文本：「delegate to a preset that may record evidence: `delegate_agent({agent:'characterization', prompt:'pm_evidence_record(...)'})`」；并在 `polymer-scientist` persona/skill 里明确「分析工具自动证据 vs 手工证据必须 delegate」。
  3. 统一证据来源语义：自动证据 `recordedBy="preset:<preset>"` / `actor` 二选一规范；`claimSupport` 文本与 payload 结果分离（见 P2-2）。
- **验收**：PI 手写 1 条 payload 证据成功（方案 A）或首次错误即可复制 delegate 方法完成登记（方案 B）；referee 场景复跑，脚本派生证据不再出现 4 连拒。
- **估计**：S（方案 B）/ M（方案 A 含权限回归测试）。

### P1-3 假设状态机非法转移的错误提示误导

- **证据**：4 次 `GATE_BLOCKED`：`proposed → refuted is not legal; allowed: conditional, archived`（×2）与 `conditional → refuted is not legal; allowed: under_test, archived`（×2）；但同一响应的 `hint` 是「cite more/stronger evidence via pm_evidence_record, then retry」——与状态机合法性无关，导致 agent 在 118 s 内重复试错并最终走 3 步链（proposed→conditional→under_test→refuted）。报告 Q6 记录了完整审计链，说明状态机本身工作正常。
- **代码位置**：`plugins/pm-research/src/tools.ts:298`（GATE_BLOCKED reason/hint 构造）。
- **修复方案**：
  1. 区分错误类型：非法转移返回 `detail: {from, to, allowed, legalPathToTarget}` 与 hint「to reach refuted: proposed→conditional→under_test→refuted；或先 transition 到 under_test」；证据不足的 gate 才给 evidence hint。
  2. 可选：增加 `pm_hypothesis_transition(..., target:"refuted", forcePath:true)` 自动按合法链原子推进（写全审计轨迹），减少 3 次调用；或将 `proposed → refuted` 设为合法**仅当**附 `refutationEvidenceIds` 且 strength=strong 的 refutes 证据（保留审计）。
  3. 在工具 description 列出合法转移表（proposed→conditional/archived；conditional→under_test/archived；under_test→supported/refuted/conditional/archived；supported/refuted→archived）。
- **验收**：非法转移响应含 `legalPathToTarget` 且 hint 不再提 evidence record；同一场景 H2/H3 驳回所需调用从 5 次降到 ≤2 次；现有状态机测试全绿。
- **估计**：S。

### P1-4 `pm_experiment_plan` `response` schema 未文档化（INVALID_ARGUMENT）

- **证据**：agent 首次传 `response:{name, unit, measurement, sigma_assumed_relative:0.3, target_effect:"N↑≥2"}` → `INVALID_ARGUMENT: response.effectSize must be > 0`；补 `effectSize:2, sigma:0.3` 后成功。schema 中 `response` 只是 `{type:'object', additionalProperties:true}`，description 没列出必填数值字段。
- **代码位置**：`plugins/pm-research/src/tools-design.ts:114-128`（`asResponse`）、`:143-152`（定义 schema）。
- **修复方案**：在 parameters 里把 `response` 展开为 `{name, effectSize, sigma, unit}` 并标必填/数值约束，description 给公式 `n=ceil(2(z_{1-α/2}+z_power)^2/(effectSize/sigma)^2)`；对常见同义字段做归一（`sigma_assumed`→`sigma`、`sigma_assumed_relative`+`effectSize` 相对值）或在错误消息列出 `required fields: name, effectSize>0, sigma>0`；返回里附一个可用于替换的合法 `response` 示例。
- **验收**：传入现有错误形态时 error message 含缺失字段与最小修复示例；正确调用 1 次成功，产出 3×3、n=3、27 run。
- **估计**：S。

### P1-5 DMA QC 对重复温度点误报 FAIL + 橡胶平台口径不统一

- **证据**：5 个 DMA 样品全部 `qc.status=FAIL`（EV-5…9）：`sampling FAIL 0.758 (<0.25 pass/<0.5 warn)`、`duplicates WARN 43`、`gaps WARN 20`。raw 中同一温度出现 2–5 行（如 114.0 °C 三行：tanδ 6.99/7.39/6.38），为仪器导出/多周期采样结构，并非脏数据；峰位（窗口 Tg 66.1/66.1/67.5/72.2/70.5，tanδ 峰高与论文完全一致）和全局峰 114.0/7.39 均正确。报告 gap #6 记「DMA QC FAIL ×5」实为工具误报。另平台值：agent 窗口 [75,95] 中位 3.47/100/122/162/159.5 MPa；基线 [80,105] 中位 48.2/114/120/146/148；论文 Table 2 只给 G′(80 °C)=3.7/57/122/197/179 MPa——三者不可直接比。
- **代码位置**：`science/src/pm_science/dma.py`（Tg/plateau/QC 计算）、`plugins/pm-research/src/tools-science.ts:532-575`（`pm_dma_analyze` schema：`tanDeltaPeakRangeC`/`plateauRangeC`）。
- **修复方案**：
  1. DMA 入口先按温度聚合去重（取同一温度组的代表值，或提供 `duplicatePolicy: mean|max|first`），QC 的 sampling/duplicates/gaps 在去重后的唯一温度轴上计算；或为 DMA 技术类型配置「允许同温重复行」阈值；QC 报告区分「多周期重复（expected）」与「异常重复」。
  2. `pm_dma_analyze` 结果增加 `storageModulusAtReferenceC`（默认 25/40/60/80/100 °C 插值）并把 plateau 区间/统计方法（median/mean、是否去除流动区）写入 payload；description 明确平台定义与论文口径。
  3. 文档/skill 提示：半结晶聚合物 E′ 平台随窗口变化大，优先报告固定温度 G′ 与窗口化平台双值；`crosslinkDensity` 对热塑性无物理意义，不应在报告出现（本次 agent 已在 KC 中沉淀）。
- **验收**：DMA 5 样 QC 重跑 status PASS（或仅保留非重复相关 warning）；payload 含 `storageModulusAtReferenceC`；平台按 [80,105] 计算与基线一致（PLA 48.2±）；referee 报告不再出现「DMA QC FAIL」gap。
- **估计**：M。

### P1-6 `kb_ingest` 与文献下载：tags/domain 生效语义 + 自动入库缺口

- **证据**：`pm_literature_download` 自动调用 `ingestKnowledgeBase`（无 domain/tags 参数），生成 doc 但不含任务 tags；随后 agent `kb_ingest(paths,tags,domain)` 返回「新增 0/更新 0/跳过 1」而不提示 tags 未应用；agent 只能 `force:true` 重灌（1.8 s，59 chunks/48 vectors）才带 tags 可检索。两次 kb_ingest 调用中一次纯属探测。
- **代码位置**：`plugins/pm-research/src/tools-literature.ts:180-220`（`pm_literature_download` 无 tags/domain 参数，`ingestKnowledgeBase` 调用）；`plugins/pm-research/src/kb-ingest.ts:40-65`；`vendor/dsh-kb-rag`（`kb_ingest` 跳过语义；如 skip 因已存在则 tags 不更新）。
- **修复方案**：
  1. `pm_literature_download` 增加可选 `domain`、`tags` 参数并透传给 `ingestKnowledgeBase`；返回 `kbIngest:{docId, chunks, vectors, tags, skipped}`，直接一次完成「下载+入库+标签」。
  2. `kb_ingest`：若文件已存在且本次传入了不同 tags，则自动仅更新 tags（不重算向量）并返回 `updatedTags`；若只能整文件重建，明确返回 `skippedReason: "exists; tags not applied — rerun with force:true"`；「跳过」时把差异写清。
  3. 文档/技能示例改成一步调用：`pm_literature_download(doi, targetPath, domain:"pla-phsq", tags:["referee-2026-12-15"])`。
- **验收**：新下载 DOI 自动入库后立即 `kb_search(filters.tags=["referee-2026-12-15"])` 命中，无需第二次 kb_ingest；已存在文件传新 tags 返回 updatedTags 或明确提示。
- **估计**：S–M（跨 plugin + vendor kb-rag 可能需要 pm 版本 bump）。

### P1-7 `read` 工具无法读取 Latin-1/Windows-1252 仪器导出

- **证据**：2 次 `read` 报 `invalid UTF-8 text`（DSC_PLA_NONISO.txt、DSC_PLA_ISO_135oC.txt），agent 改走 pwsh `Get-Content -Encoding windows-1252`/Python 脚本；Netzsch/POM 导出常见 `°C` 等 Latin-1 字节。虽本场景绕开，但增加了 22 次 pwsh 的开端。
- **代码位置**：harness `read` 工具（非本仓库插件），及可在 pm-research/技能侧规避。
- **修复方案**（优先 harness；若不可改则插件侧兜底）：
  1. `read` 在 UTF-8 解码失败时回退 `cp1252/latin-1` 并提示 `decoded as windows-1252 (lossy fallback)`（返回原文仍可读），或增加 `encoding` 参数。
  2. 短期兜底：在 polymer 技能中加入「仪器导出编码处理」：先用 `pm_import_instrument` 或 `pwsh Get-Content -Encoding windows-1252`；同时 `pm_import_instrument` 已记录 encoding（可扩展）。
- **验收**：`read` 直接读取 `DSC_PLA_NONISO.txt` 成功并显示 `°C`/表头；无 invalid UTF-8 失败。
- **估计**：S（harness）或文档兜底。

### P1-8 `pm_import_instrument` 未覆盖真实复杂导出，agent 绕过它手写 ~500 行解析脚本

- **证据**：`pm_import_instrument` 调用 **0 次**；agent 花 22 pwsh + 4 write + 15 edit 自写 `parse_raw.py`（22,879 B）及 `diag_noniso_dma_iso.py`（9,101 B），产生多轮调试（TGA parser `DTG` 未绑定、列识别错误等）；约 41/133 次调用与手写解析/整理相关（≈31%）。`pm_import_instrument` 已支持 `netzsch_dsc`（多段扫描默认取第二段）、`netzsch_dma`、`tga_csv`，但不支持本次：DSC ISO（Time/min + DSC + Integral(%) + preamble 行）、NONISO 三个同名列（需要按段拆列/至少全列保留而非只取一段）、TGA 2 列缺 Time/DTG（需合成时间/数值 DTG）、德式小数逗号+分号、windows-1252、Excel 时间串。
- **代码位置**：`plugins/pm-research/src/tools-science.ts:735-795`；`science/src/pm_science/importers.py`（kind 分支、encoding/分隔符嗅探、anomaly 输出）。
- **修复方案**：
  1. 扩展 `importers.py`：
     - `netzsch_dsc`：识别 ISO 导出（存在 `Integral` 列）→ kind `netzsch_dsc_iso`，tidy 保留 `dsc` + `integral_pct`；多同名列 NONISO 输出 `segment` 或 `col1/col2/col3` 并写 `columns` 元数据（列身份可由下游指纹判定），不静默丢列；
     - TGA 2 列：记录 `derivedTime`, `numericDtg` provenance，输出 `dtg_percent_per_min`（用 heatingRate 合成）且标记 derived；
     - 编码（windows-1252/latin-1）、德语小数逗号、空值、空行、Excel `[h]:mm:ss` 损坏单元格 → anomalies 清单（写 `import.json`）；
     - 统一输出 `import.json` 含 `encoding/separator/decimalStyle/columns/suggestedArgs/anomalies`。
  2. 技能/prompt 强制顺序：先 `pm_import_instrument(kind:"auto")`；返回 `UNSUPPORTED_FORMAT` 才能写自定义 parser，并在报告/证据注明原因；对该场景把「手写 parse_raw.py」列为反模式。
  3. 与 P0-1 联动：import ISO 后直接可喂 `pm_isothermal_crystallization_analyze`（tidy CSV 的 integral_pct）。
- **验收**：对 `cases/referee-2026-12-15/raw` 31 文件批量 `pm_import_instrument`（或至少 ISO 5 + NONISO 5 + TGA 6 + DMA 5 + SGR 10）产出 tidy + anomalies，覆盖编码/逗号/Excel 时间串；referee 重跑时手写 pwsh 解析调用 <10 次（目标从 22 降到 ≤5）。
- **估计**：L（importers 核心改造 + 测试；可拆 2 PR）。

---

## 4. P2 — 调用效率、一致性与工程质量

### P2-1 批量同错 + 重复调用防护（工具调用优化）

- 证据：5 个 `pm_dsc_analyze` 同批同缺参全败；`pm_analysis_report` 2 次完全相同调用；`edit` 2 次相同调用；`pm_hypothesis_transition` 12 次里 4 次非法。
- 方案：
  - Host/调度层：同一 step 内同名工具 + 完全相同参数失败后，同批后续相同错误调用不再实际执行（或标记 `skippedDuplicateAfterFailure`）；同一 session 内工具请求指纹（name+args）重复 ≥2 时返回 `warnings: duplicate call detected`（或 harness 侧 dedup hints）。
  - `pm_dsc_analyze` schema 条件必填（见 P1-1）；错误消息给最小修复示例。
  - 报告前轻量 preflight（见 P2-3）。
- 验收：referee 日志中 5 连败与 2 组重复调用消失；总调用数下降 ≥10%。

### P2-2 自动证据 `claimSupport` 文本与 payload 结果数值不一致

- 证据：EV-15/16/17/19 的 `claimSupport` 写 333.0/330.3/330.2/314.9，同条 `payload.result.onsetC` 为 332.892/329.444/329.615/314.181（差 0.7–0.8 K），最终报告用的是 payload。EV-15 的 `claimSupport` 由调用者预填（模型先写文本再跑工具），非工具生成。
- 方案：`pm_*_analyze` 的自动证据：若传入 `claimSupport` 含数字，返回 `claimSupportCheck:{mismatchedTokens:[...]}` 警告，或把 claimSupport 改为 template 变量（{tdC}）由工具填充；证据列表/报告展示时用 payload 的 `summary` 字段。技能中要求「claimSupport 用定性表述，数字放 payload」。
- 验收：referee 证据表中 claimSupport 数字与 payload 差异 >0.2 自动 warning；重跑无差异。

### P2-3 `pm_analysis_report` payload 错误可定位与幂等

- 证据：payload 传字符串被 schema 拒（需 object）；payload.json 手工编辑后 position 14666 语法错（REPORT_PAYLOAD_UNREADABLE 已含 JSON 报错与 schema）→ agent 用 edit 修好；同参重复调用 2 次。
- 方案：`pm_analysis_report` 支持直接传对象（schema 已要求，但错误消息给出示例）；若 `REPORT_PAYLOAD_UNREADABLE`，返回出错行文本上下文（前后 40 字符）与不合法片段的期望（例如未闭合引号/逗号）；输出 `dryRun:true` 可先校验 payload 不写文件；检测输出文件已存在且未变则跳过重复生成（幂等）。
- 验收：故意破坏 payload.json 后错误含行上下文；同一 payload 二次调用返回 `unchanged=true` 不再重写；总报告调用从 3 次降到 ≤2。

### P2-4 `pm_nucleation_analyze` 数值表达与判据透明

- 证据：EV-21/22 `growthDiffPValue: 0`（极小值截断为 0 显示）；`growthChanged` 阈值 10% 未出现在请求 schema（结果 summary 有 thresholds）；对比 verdict 统一 `insufficient-nucleation-density` 正确，但报告表述「0.95–1.06」未体现 p=0.020/0.029 显著。
- 方案：p 值输出 `<1e-6` 字符串或 `pValueFormatted`；在 schema description 写阈值（`growthChangeFraction`/`nucleationChangeFraction` 可覆写）；summary 增加 `significantButWithinThreshold` 列表。
- 验收：referee 场景调用返回可读 p 值与阈值；报告自动可引「统计显著但效应量 <10%」。

### P2-5 交付一致性自动体检（避免同一次会话内证据表与报告主口径分叉）

- 证据：EV-10…14 工具自动窗 Xc（29.05/41.36/40.12/43.11/39.36）与报告 Q3 主表脚本宽窗（21.9/47.8/46.7/50.8/53.7）并存；报告已透明双列但证据 payload 未指向主口径。EV-27 假 GAP 进入 8 gaps 与实验设计响应说明。
- 方案：`pm_analysis_report` 产出前 lint：每个 gap 必须含 `checkedColumns` 清单（证明已检查过 Integral/derived 列）；数字出现于报告正文而无 EV 引用处给出 warning；对同一指标多口径时要求 `primary:true` 与 `uncertainty` 字段；与 P0-1 的「数据可用性审计清单」联动。
- 验收：referee-2026-12-15 复跑时报告 Q1 无假 GAP；lint 对无 EV 数字给出 warning 0 或显式豁免。

---

## 5. 已在本轮修复（回归通过）

| # | 修复 | 文件 | 验证 |
| --- | --- | --- | --- |
| 1 | OA 下载 allowlist 增加 OpenAlex 绿色 OA 仓库主机 `upcommons.upc.edu`（保持 http/https、主机校验、拒绝 localhost/私有/保留地址） | `science/src/pm_science/litsearch.py` | DOI 10.1007/s10853-024-10328-w 从 `OA_LINK_ONLY`（BLOCKED_HOST_NOT_ALLOWLISTED）→ `DOWNLOADED` 5,037,899 B；全链 KB 成功 |
| 2 | `pm_literature_read` 分段游标：`startChar` 入参、返回 `startChar/truncated/nextStartChar`；CLI 与非 PDF 路径窗口化 | `science/src/pm_science/cli.py`、`plugins/pm-research/src/tools-science.ts`（+ 构建产物 `plugins/pm-research/lib`） | CLI chunk2（startChar=30000）含 Conclusions/References、truncated=false；pm-research build 通过；literature 相关测试 12/12；实机 4 段读完全文 55,307 chars |

---

## 6. 执行排期建议（PR 拆分）

- **Phase A（下一补丁 2.7.2，P0 全部）**
  - PR-A1：P0-2 mechanism_screen direction/coefficient_signs + 回归测试（S）
  - PR-A2：P0-3 TGA timeUnit 推断/自检 + 测试（S–M）
  - PR-A3：P0-1 ISO 等温结晶工具（engine + Host + skill + fixture 回归，与 P1-8 的 ISO importer 可同 PR 或紧邻）（M）
  - 验收：referee-2026-12-15 场景重跑（新项目，38 项证据左右），Q1 给出 t½/Avrami、screen 判词正确、TGA DTG 幅值正确；总判定升级为可复现。
- **Phase B（2.8.0，P1 体验/口径）**
  - PR-B1：P1-1 DSC 窗口/基线 + 条件必填 + P2-4 nucleation p 值
  - PR-B2：P1-3 hypothesis hint/legalPath + P1-4 experiment_plan schema + P2-1 dedup/fail-fast
  - PR-B3：P1-2 evidence 权限/hint + P1-6 kb ingest tags/下载参数 + P2-2 claimSupport 检查
  - PR-B4：P1-5 DMA QC/plateau + P1-7 read 编码（harness 或兜底）
  - PR-B5：P1-8 importers 扩展（ISO/NONISO/TGA 2列/编码/异常）+ skill「先 importer 后手写」
  - PR-B6：P2-3 report payload UX + P2-5 报告 lint
- **Phase C（2.8.x/2.9.0，能力增强）**
  - 等温结晶模板化分析（130/135/140 三温度批量 → t½ 表、Avrami n/K、核对论文 Fig. 6）；
  - 判别实验设计模板（N + t½ + G 三响应一次生成；支持响应别名/相对效应）；
  - 一致性证据审计（每次新证据 vs 既有 EV/论文值 delta 提示）；
  - 论文表值抽取与 raw 复现自动对照（如本次 2phSQ Table 3 不一致自动生成 refutes 证据候选）。

---

## 7. 验收总清单（本轮交付对应）

- [x] 启动项目（dev app CDP 9335，49 工具）并完成真实极限场景作业（`PR-32-be79`，VERDICT PARTIAL）。
- [x] 论文检索 → OA 下载 → 入库（59 chunks/48 vectors）→ kb_search（tags，hybrid）→ 分段读全文 → 提取 4 条 DOI 证据：全链实测通过（修复 allowlist + startChar 后）。
- [x] 知识库（10 docs/88 chunks/77 vectors，KC-p-12-c394 tags 可检索）与领域记忆（mem-15/16，memoryId 回读）真实投入使用。
- [x] 数据处理实测：DMA 伪峰/窗口 Tg/平台、DSC 单位自洽/三列身份/冷结晶、TGA T5/残渣/第二台阶、SGR 损坏与恢复、ISO Avrami（独立基线反例）；2phSQ 论文表值不一致独立确认。
- [x] 机理分析实测：4 竞争假设、状态机完整链、纯否证、gate、实验设计、知识卡 reviewer approve、报告。
- [x] 工具调用审计（133 调用：错误/重试/权限/参数/重复/绕行）与设计优化清单（P0/P1/P2）。
- [x] 修复 P0 并回归（Phase A，2026-12-16 落实）：P0-1 ISO 等温结晶工具/导入/技能 + t½/n 与独立基线逐位一致；P0-2 direction/coefficient_signs/directionChecks + 回归；P0-3 TGA timeUnit 推断/DTG 60× 交叉校验 + 回归。
- [x] 修复 P1/P2 并回归（Phase B/C 核心项，2026-12-16 落实）：P1-1…P1-8、P2-1…P2-5 已实现并通过 selftest/golden/vitest/真实 31 文件导入矩阵与实机复跑验收；验收记录见 `docs/polymechanism/acceptance/2026-12-16-optimization-acceptance.md`。注：P1-7 的 harness 原生 `read` 未改上游 vendor runtime，采用插件侧兜底（导入器识别 windows-1252/latin-1 + `pm_literature_read` 回退 + 技能禁止直接 read 原始仪器文件）；Phase C 远期增强项（130/135/140 批量模板、论文表值自动对照）不在本轮 P0/P1/P2 范围。
