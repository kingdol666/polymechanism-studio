# 09 — API 与工具契约

> 约束来源：`defineTool` 实际支持范围（`type` 仅 `string|number|integer|boolean|null|array|object|json|oneOf`；不支持 `min/max/pattern/anyOf/format`；`object` 必须显式 `additionalProperties`）。**所有数值范围/格式校验写在 `execute` 内并返回结构化错误**，不写进 schema（写了也不生效）。
> 命名：Agent 工具 `pm_<域>_<动作>`；Host 服务方法 camelCase；HTTP 路由 `/pm/<service>/<method>`。

---

## 1. 通用约定

### 1.1 错误形状（所有工具统一）

```ts
interface PmError { ok: false; error: {
  code: 'INVALID_ARGUMENT'|'NOT_FOUND'|'CONFLICT'|'PERMISSION_DENIED'
      | 'GATE_BLOCKED'|'RANGE_VIOLATION'|'DEPENDENCY_UNAVAILABLE'|'INTERNAL';
  message: string;          // 人话，可直接展示
  details?: Record<string, unknown>;
  hint?: string;            // 可操作建议（重试/换工具/补证据）
} }
```

### 1.2 成功形状

```ts
{ ok: true; data: T; meta?: { revision?: number; gate?: GateVerdict; warnings?: string[] } }
```

### 1.3 版本与兼容

- 工具名一旦发布不重命名；破坏性变更 → 新增 `_v2` 并保留旧版一个发布周期。
- 所有写操作接受可选 `expectedRevision`（乐观并发），不匹配返回 `CONFLICT`。

---

## 2. Agent 工具（Host，`defineTool`）

### 2.1 项目

```ts
pm_project_create
  parameters: { title:{type:'string',required:true}, question:{type:'string',required:true},
                domain:{type:'string',enum:['pva-optical-film','generic-polymer'],required:true},
                preset:{type:'string'} }
  returns: { projectId, title, presetDefault }

pm_project_status
  parameters: { projectId:{type:'string',required:true} }
  returns: { project, counts:{hypotheses,evidence,edges,cards}, openQuestions[], gateWarnings[] }

pm_project_link_workspace
  parameters: { projectId:{type:'string',required:true}, workspacePath:{type:'string',required:true} }
```

### 2.2 证据

```ts
pm_evidence_record
  parameters: {
    projectId:{type:'string',required:true},
    kind:{type:'string',enum:['experiment','cae','characterization','literature','simulation'],required:true},
    claimSupport:{type:'string',required:true},                 // 它支持/反驳什么
    polarity:{type:'string',enum:['supports','refutes','neutral'],required:true},
    strength:{type:'string',enum:['strong','moderate','weak'],required:true},
    sourceType:{type:'string',enum:['doi','dataset','file','run'],required:true},
    sourceRef:{type:'string',required:true},
    artifactPath:{type:'string'},                               // 可选：落盘产物
    payload:{type:'object',additionalProperties:true}            // 结构化数值
  }
  // execute 内校验：artifactPath 存在且计算 sha256；DOI 走 Crossref 解析；
  // 同一 sourceRef+hash 去重（返回已存在证据 id，不重复写）
  returns: { evidenceId, hash, deduped:boolean }

pm_evidence_query
  parameters: { projectId:{type:'string',required:true},
                polarity:{type:'string',enum:['supports','refutes','neutral']},
                kind:{type:'string'}, linkedTo:{type:'string'}, limit:{type:'integer'} }
  returns: { items: EvidenceSummary[], total:number }

pm_evidence_verify
  parameters: { projectId:{type:'string',required:true}, evidenceId:{type:'string'} }
  returns: { verified:boolean, brokenAt?:string, chainLength:number }
```

### 2.3 假设

```ts
pm_hypothesis_propose
  parameters: {
    projectId:{type:'string',required:true},
    statement:{type:'string',required:true},
    competitors:{type:'array',items:{type:'string'}},            // 竞争假设 id 或陈述
    mechanismEdgeIds:{type:'array',items:{type:'string'}},
    evidenceIds:{type:'array',items:{type:'string'}},
    testDesign:{type:'object',additionalProperties:false,properties:{
      design:{type:'string'},observable:{type:'string'},
      expectedIfTrue:{type:'string'},expectedIfFalse:{type:'string'}}}
  }
  returns: { hypothesisId, status:'proposed', gate:GateVerdict }

pm_hypothesis_transition
  parameters: { projectId:{type:'string',required:true}, hypothesisId:{type:'string',required:true},
                to:{type:'string',enum:['conditional','under_test','supported','refuted','archived'],required:true},
                rationale:{type:'string',required:true},
                evidenceIds:{type:'array',items:{type:'string'}} }
  // 服务端状态机 + 不变量校验：
  //  supported/refuted 需 ≥2 证据(≥1 strong) + 判别实验 + Gate 通过，否则 GATE_BLOCKED
  returns: { hypothesisId, from, to, gate }

pm_hypothesis_query
  parameters: { projectId:{type:'string',required:true},
                status:{type:'string',enum:['proposed','conditional','under_test','supported','refuted','archived']} }
  returns: { items: Hypothesis[], total, byStatus:Record<status,number> }   // 只读状态机视图，收尾核对/报告引用用
```

### 2.4 机理图谱

```ts
pm_mechanism_query
  parameters: {
    projectId:{type:'string',required:true},
    anchors:{type:'array',items:{type:'string'},required:true},   // 节点名/符号/ID
    conditions:{type:'object',additionalProperties:true},        // {temperatureC,drawRatio,strainRate,...}
    hops:{type:'integer'}                                        // 默认 2；同时作为路径最大边数
  }
  returns: { nodes: MechanismNode[], edges: MechanismEdge[], paths: MechanismPath[],
             missingKnowledge: string[] }                         // ★paths 对 anchors 两两枚举

pm_mechanism_propose_edge
  parameters: {
    projectId:{type:'string',required:true},
    from:{type:'string',required:true}, to:{type:'string',required:true},
    relation:{type:'string',enum:['increases','decreases','determines','couples','competes','mediates'],required:true},
    equation:{type:'string'},
    conditions:{type:'object',additionalProperties:true},
    theorySource:{type:'object',additionalProperties:true},       // {doi,textbook,chapter}
    evidenceIds:{type:'array',items:{type:'string'}},
    applicability:{type:'string',enum:['candidate','established'],required:true}
  }
  // 'established' 需 theorySource + ≥1 strong supports 证据，否则降级 candidate 并 warn
  returns: { edgeId, applicability, gate }

pm_mechanism_path
  // 无独立工具：pm_mechanism_query 对 anchors 两两枚举有向路径（≤hops），
  // 结果按 confidence 乘积排序去重。
  parameters: { projectId:{type:'string',required:true}, anchors:{type:'array',items:{type:'string'}},
                hops:{type:'integer'} }
  returns: { paths:[{ nodes:string[], edges:string[], strength:number }] }
```

### 2.5 模型

```ts
pm_model_list
  parameters: { domain:{type:'string'} }
  returns: { items:[{ id,name,domain,status,validRange }] }

pm_model_describe
  parameters: { modelId:{type:'string',required:true} }
  returns: { spec: ModelSpec }                                  // 含方程 LaTeX、参数约束

pm_model_fit
  parameters: { projectId:{type:'string',required:true},
                dataPath:{type:'string',required:true},              // 工作区 CSV（time,signal）
                timeColumn:{type:'string'}, signalColumn:{type:'string'},
                model:{type:'string',enum:['maxwell','kww'],required:true} }
  // 服务端调用 science engine；结果归档并自动登记证据（record 默认 true）
  returns: { analysis:{params,fit:{rmse,r2},halfTime}, evidence, artifactPath }

pm_mechanism_screen
  parameters: { projectId:{type:'string',required:true},
                dataPath:{type:'string',required:true},              // 工作区正交实验 CSV（条件列 + 响应列）
                hypotheses:{type:'string',required:true},            // JSON 数组：{id,name,rationale,terms:[{response,form,factors}],predictions?}
                requiredResponses:{type:'string[]'},                 // 每个机理必须解释的响应；缺失即判未覆盖
                uncertaintyColumn?:string, minR2?:number, minAdjR2?:number }
  // minAdjR2 默认 0.6；小样本（n≤6 的配方序列）应显式降低（如 0.2），否则任何机理都无法存活，
  // 筛选退化为"全淘汰 + 排名"。有效阈值在 analysis.options 回显。
  // 对每个候选机理逐响应拟合（linear/interaction/quadratic/log/power/exp/arrhenius），
  // 按 R²/adjR²/AICc/方向一致/覆盖率给出 explainsAll 与排名；输出淘汰原因、
  // 两两判别实验建议与缺口。结果归档并自动登记证据（record 默认 true）。
  returns: { analysis:{ranking,best,survivors,eliminated,hypotheses,coverage,
             discriminators,nextExperiments,gaps}, evidence, artifactPath }

pm_dsc_analyze
  parameters: { projectId:{type:'string',required:true},
                dataPath:{type:'string',required:true},              // 工作区 CSV（温度 °C, 热流 mW）
                temperatureColumn?:string, heatFlowColumn?:string,
                polymer?:string,                                     // ΔHm0 查表键：pe/pp/pet/pla/pva/pa6/pcl/pvdf/...
                deltaH0Jg?:number,                                    // 覆盖 100% 结晶熔融焓
                endothermSign?:number,                                // -1 吸热向下（默认）/ +1 向上
                heatingRateCPerMin?:number, sampleMassMg?:number,     // 换算 J/g 必需
                heatFlowUnit?:'mW'|'mW/mg'|'W/g',                    // mW/mg 与 W/g 需 sampleMassMg
                tgRangeC?:[number,number],
                transitionGate?:{tgMinAmplitudeNoiseFactor?,tgMinAmplitudeSpanFraction?,tgMaxWidthC?,
                                 tgMaxMidShiftC?,tgMaxBaselineCurvature?,tgMaxNarrowConvexWidthC?,
                                 coldMeltingSeparationC?} }          // 判据回滚开关（默认见 dsc.TRANSITION_GATES）
  // 迭代多项式基线 → 熔融峰面积/速率/质量得 ΔHm。Tg 为「二次基线+logistic 台阶」拟合：
  // 只有漂移校正后的台阶幅度过门、且中点贴近对比极值、且非窄而凸的基线下陷恢复时才接受
  // （0-5phSQ/2phSQ 的 80.9-85 °C 伪 Tg 由此拒绝；真 Tg 弱于阈值时报 null，不猜）。
  // 冷结晶峰的积分结束点必须早于熔融 onset 5 °C，否则视为熔融肩峰而非独立 Tcc。
  returns: { analysis:{transitions,melting,glassTransition,deltaHmJg,deltaHm0Jg,
             crystallinityPercent,conversion,quality}, evidence, artifactPath }

pm_tensile_analyze
  parameters: { projectId:{type:'string',required:true},
                dataPath:{type:'string',required:true},              // 工作区 CSV（工程应变, 工程应力 MPa）
                strainColumn?:string, stressColumn?:string,
                elasticWindow?:[number,number], yieldOffset?:number }
  // 最强线性窗模量 + 0.2% 偏置屈服 + UTS/断裂伸长/韧性 + Hollomon 硬化指数。
  returns: { analysis:{modulusMpa,modulusFit,yieldStrengthMpa,yieldStrain,utsMpa,
             strainAtUts,breakStressMpa,breakStrain,elongationPercent,toughnessMJm3,
             hardening,quality}, evidence, artifactPath }

pm_rheology_analyze
  parameters: { projectId:{type:'string',required:true},
                dataPath:{type:'string',required:true},              // 工作区 CSV
                omegaColumn?:string,                                 // rad/s；应变扫描省略
                storageColumn:{type:'string',required:true},         // G′ Pa
                lossColumn?:string,                                  // G″ Pa（频率扫描必需）
                strainColumn?:string,                                // %（应变扫描必需）
                temperatureColumn?:string, referenceTemperatureC?:number }
  // 频率扫描：终端斜率/交点/Cross η0；应变扫描：LVE 上限；多温度：TTS+WLF。
  returns: { analysis:{mode,terminal,crossover,etaStarAtLowestRadS,crossModel,
             strainSweep?,tts?{referenceC,shiftFactors,wlf}}, evidence, artifactPath }

pm_tga_analyze
  parameters: { projectId:{type:'string',required:true},
                dataPath:{type:'string',required:true},              // 温度 °C, 质量 % 或 mg
                temperatureColumn?:string, massColumn?:string,
                massUnit?:'percent'|'mg', heatingRateCPerMin?:number,
                timeColumn?:string, timeUnit?:'s'|'min',              // 厂商按分钟导出时必须给 min，否则 %/min 高 60×
                onsetFraction?:number, atmosphere?:string }
  // 总失重 5% 交点 onset；DTG 峰 Td；残余质量；分步失重（最多 5 步）；内嵌 QC。
  returns: { analysis:{onsetC,tdC,residuePercent,massLossPercent,steps,conditions,qc}, evidence, artifactPath }

pm_dma_analyze
  parameters: { projectId:{type:'string',required:true},
                dataPath:{type:'string',required:true},              // 温度 °C, E′ MPa, 可选 E″ MPa / tanδ
                temperatureColumn?:string, storageColumn:{type:'string',required:true},
                lossColumn?:string, tanDeltaColumn?:string,
                plateauRangeC?:[number,number], densityKgM3?:number }
  // tanδ 列优先；没有 tanδ 时由 E″/E′ 导出，只有 E′ 时用对数斜率拐点（误差大，会标注）。
  // 橡胶平台窗口内 E′ 中位；ν=E′/(3RT)，给密度时算 Mc。
  returns: { analysis:{glassTransitionC,tanDeltaPeakC,rubberyPlateauMPa,
             plateauRangeC,crosslinkDensityMolM3,molarMassBetweenCrosslinksKgMol,qc}, evidence, artifactPath }

pm_nucleation_analyze
  parameters: { projectId:{type:'string',required:true},
                dataPath:{type:'string',required:true},              // CSV: sample,time,radius[,density]
                sampleColumn?:string, timeColumn?:string, radiusColumn?:string,
                densityColumn?:string,                               // 省略时按列名含 density/nuclei 自动识别；无列=未直测
                timeUnit?:'min'|'s', reference?:string }
  // 逐样品对 R(t) 做线性回归：G、标准误、R²、p；有 N 列时给 N 均值与 dN/dt。
  // 与 reference 对比：N 上升 ≥25% 且 G 不变（≥10% 且差异 p<0.05 才算变）=heterogeneous-nucleation；
  // G 变化且 N 未升=growth-dominated；两者同时=mixed；缺 N=insufficient-nucleation-density（不猜机理）。
  returns: { analysis:{reference,timeUnit,samples[],comparisons[],summary{verdict,thresholds,note}},
             evidence, artifactPath }

pm_arrhenius_fit
  parameters: { projectId:{type:'string',required:true},
                dataPath:{type:'string',required:true},              // 温度 + 正值
                temperatureColumn?:string, valueColumn?:string,
                temperatureUnit?:'C'|'K', valueName?:string }
  // ln(value) = ln(value0) + Ea/(RT)；返回 Ea kJ/mol、指前因子、R²、温度范围。
  returns: { analysis:{activationEnergyKJmol,preExponential,r2,points,temperatureRangeK}, evidence, artifactPath }

pm_waxs_index
  parameters: { qPeaks:number[],                                     // nm⁻¹，先由 pm_saxs_pro peaks 得到
                polymer?:string, toleranceNmInv?:number, minMatches?:number }
  // 内置 PE 正交/六方、PP α、PLA α、PET、PA6 α 的 d-spacing 表；返回候选、matched(hkl,q,Δq)、
  // unmatched 峰与 adjacent q ratios。只给 CANDIDATE；2 峰时 confidence=low/ambiguous。
  returns: { status:'CANDIDATE',observedQNmInv,adjacentQRatios,candidates,note }

pm_saxs_pro
  parameters: { projectId:{type:'string',required:true},
                dataPath:{type:'string',required:true},              // 工作区 CSV（q, intensity）
                qColumn?:string, intensityColumn?:string,
                op:{type:'string',enum:['peaks','porod','kratky'],required:true},
                qUnit?:{type:'string',enum:['nm^-1','A^-1']},
                peakCenters?:number[], fitRange?:[number,number], maxPeaks?:number,
                qcKind?:'saxs'|'waxs'|'auto' }                       // 默认 auto：q>20 nm⁻¹ 自动用 WAXS 量程
  // peaks：q*/d=2π/q*/Scherrer Lc=2πK/Δq；porod：Kp/不变量 Q/比表面 S/V=πKp/Q；kratky：q²I 峰。
  returns: { analysis:{peaks?,peakCount,porodConstantKp?,invariantQ?,
             surfaceToVolumeNmInv?,qPeakNmInv?,quality}, evidence, artifactPath }

pm_import_instrument
  parameters: { projectId?:string,
                dataPath:{type:'string',required:true},              // 仪器原始导出，只读
                kind?:'auto'|'netzsch_dsc'|'ta_dsc'|'netzsch_dma'|'ta_dma'|'zwick_tensile'|'instron_tensile'|'tga_csv'|'ftir_csv'|'saxs_csv'|'generic_csv',
                gaugeLengthMm?:number, areaMm2?:number,              // 力/位移拉伸导出必需，拒绝猜截面
                sampleMassMg?:number,                                // 记录到 provenance，并用于 mW/mg 归一
                xColumn?:string, yColumn?:string, sheetName?:string, // .xlsx/.xlsm 页签（默认第一页）
                outputDir:{type:'string',required:true}, name?:string }
  // 嗅探编码/分隔符/表头，转换到 tidy CSV；热流单位原样保留（不静默换算）。
  // DMA：温度 + E′ + E″/tanδ，模量 GPa/kPa/Pa 归一到 MPa；.dm8d 二进制要求先导出 ASCII/TXT。
  // Excel：.xlsx/.xlsm 用 stdlib zip+XML 读取（拒绝 DTD/实体，64 MiB/part 上限）；.xls 需另存。
  returns: { status, format, tidyPath, provenancePath, rows, columns, preview,
             qc:{status,checks,stats}, warnings,
             provenance:{sourceSha256,encoding,delimiter,mapping,units,conversion,suggestedArgs} }

pm_data_qc
  parameters: { projectId?:string, dataPath:{required:true},
                kind?:'dsc'|'tensile'|'rheology'|'waxs'|'waxs_q'|'ftir'|'saxs'|'tga'|'dma'|'generic',
                xColumn?:string, yColumn?:string, xName?:string, yName?:string }
  // 采样步长/间隙/重复点、单调性、单位范围、SNR、基线漂移、削顶、正模量。
  returns: { analysis:{status:'PASS'|'WARN'|'FAIL',summary,
             checks:[{name,status,value,threshold,message}],stats}, evidence, artifactPath }

pm_fastpath
  parameters: { projectId?:string, manifestPath:{required:true},
                outputDir?:string, generateReport?:boolean }
  // manifest.curves[] = {id, kind:'dsc'|'tga'|'dma'|'tensile'|'rheology'|'waxs'|'ftir'|'saxs'|'saxs_pro',
  //                      path, x?, y?, args?}；path 相对 manifest；args 用工具同名 camelCase。
  // saxs_pro 的 peaks 现在把峰位 q/d/FWHM/amplitude 一并回标量；WAXS 曲线用 qcKind=waxs 或 auto。
  // 一次调用批量分析；完整结果写 curves/<id>.json，返回值只有标量指标+QC。
  returns: { analysis:{status,curveCount,okCount,failedCount,qc:{PASS,WARN,FAIL},
             curves:[{id,kind,qc,metrics,headline,fullResultPath,sourceSha256}],
             report?{htmlPath,markdownPath},summaryPath}, evidence, artifactPath }

pm_experiment_plan
  parameters: { factors:[{name, levels:[...], unit?}], response:{name, effectSize, sigma, unit?},
                alpha?:number, power?:number, replicates?:number, blocking?:string[], seed?:number }  // 全因子矩阵 + 每组样本量（正态近似功效公式）+ 随机化顺序 + block 提示
  returns: { cells, sampleSize:{nPerCell, recommended, standardizedEffect}, totalRuns,
             designMatrixPreview[], randomization:{seed, orderPreview[]}, blocking, warnings[] }
  // 这是设计计划，不是实验数据；不得当作测量证据
```

### 2.6 知识（RSI）

```ts
pm_knowledge_query
  parameters: { scope:{type:'string',enum:['global','project','agent']},
                status:{type:'string',enum:['pending','approved','rejected','superseded']},
                projectId:{type:'string'},   // 只返回回链到该项目的卡（scope=project 时建议传）
                domain:{type:'string'} }     // 只返回该领域的卡
  returns: { items: KnowledgeCard[], total }

pm_knowledge_propose
  parameters: {
    scope:{type:'string',enum:['global','project','agent'],required:true},
    kind:{type:'string',enum:['fact','method','pitfall','decision','edge-candidate'],required:true},
    title:{type:'string',required:true}, body:{type:'string',required:true},   // Markdown
    links:{type:'object',additionalProperties:true},                            // {nodeIds,edgeIds,evidenceIds}
    projectId:{type:'string'}, domain:{type:'string'}
  }
  // 服务端写 origin{taskId,sessionId,agent}，状态 pending；重复标题+内容哈希去重
  // projectId 必须存在（未知项目 -> PROJECT_NOT_FOUND）；domain/links 原样落卡
  returns: { cardId, status:'pending' }

pm_knowledge_review
  parameters: { cardId:{type:'string',required:true},
                decision:{type:'string',enum:['approve','reject','supersede'],required:true},
                rationale:{type:'string',required:true} }
  // 仅 polymer-reviewer preset 或人类 UI 可调用（工具级权限）
  // approve = RSI 晋升：写 <workspace>/knowledge-cards/<id>-<slug>.txt 并 kb_ingest，
  // 标签 knowledge-card / kind:<k> / scope:<s> / project:<id> / domain:<id>；
  // 卡片记录 kbPath / promotedAt；KB 不可用或权限拒绝 -> promotedError（批准仍生效）
  returns: { card:{...,kbPath?,promotedAt?,promotedError?}, promotion:{ok,path?,skipped?} }
```

### 2.7 门控

```ts
pm_gate_check
  parameters: { kind:{type:'string',enum:['claim','edge','hypothesis','optics','model-use'],required:true},
                projectId:{type:'string',required:true},
                payload:{type:'object',additionalProperties:true} }
  returns: { verdict:'pass'|'warn'|'block', checks:[{rule:string,ok:boolean,detail:string}], requiredEvidence:string[] }
```

### 2.8 文献

```ts
pm_literature_read
  parameters: { path:{type:'string',required:true}, maxChars:{type:'integer'} }   // 工作区内 PDF/TXT/MD
  returns: { status, pages, title, author, chars, truncated, text }

pm_literature_extract
  parameters: { projectId:{type:'string',required:true},
                sourceType:{type:'string',enum:['doi','file'],required:true},
                sourceRef:{type:'string',required:true}, title:{type:'string',required:true},
                claims:{type:'array',items:{claim,polarity,strength}},required:true }
  // 每条 claim 登记一条证据；重复内容由账本哈希去重
  returns: { title, sourceRef, recorded:[{evidence,deduped}] }
```

### 2.8b 领域注册与知识库（2.7.0）

```ts
domain_bootstrap                                    // dsh-domain-router
  parameters: { id?:string, name?:string, description?:string, keywords?:string[],
                kbRoot?:string /* '.kb-papers' */, notesRoot?:string, makeActive?:boolean /* true */ }
  returns: { ok, created, domain?, activeDomain, domains[], warnings[] }
  // 只为 domain_list=[] 的工作区写入 domains/<id>/domain.json + registry.json + .pm-domain/state.json；
  // 幂等：已有领域时 created=false 且不改动任何文件；kbRoot/notesRoot 必须位于工作区内且不能是工作区根。

kb_ingest                                           // dsh-kb-rag >= 1.6.8-pm3
  parameters: { ..., tags?:string[] }
  returns: { ..., totals, files[] }
  // tags 去重保序、<=32 个、单个 <=64 字符，写入 docs.tags（SQLite schema v6）。
  // 内容未变（sha256 相同）时也允许只更新 tags；省略 tags 保留库内旧标签。

kb_search / kb_rag filters
  filters: { ..., tags?:string[] }                  // json_each 精确匹配，全部命中（AND）

pm_kb_note                                          // pm-research
  parameters: { text:string, title?:string, tags?:string[], projectId?:string, kbRoot?:string }
  returns: { ok, data:{ path, title, tags, kbIngest, projectId?, evidence? } }
  // tags 同时写正文头与 kb_ingest；kbRoot 覆盖 active domain 的库目录；
  // projectId 时把笔记登记为项目证据账本中的 neutral/weak 文件证据（哈希去重）；
  // pm_evidence_record 不可用或权限拒绝 -> evidence.skipped，笔记写入与索引不受影响。

文献页 HTTP（同源、已认证）
  POST /api/pm-domain/bootstrap { workspace, id?, name?, ... } -> { created, domains[], activeDomain }
  POST /api/pm-domain/ingest    { workspace, domain, paths?:string[] }
       -> { requested, result }   // paths 省略 = 入库该领域全部未入库 PDF；单批上限 200，越界路径被拒绝
```

### 2.8a 文献检索与下载（docs 11，G013）

```ts
pm_literature_search
  parameters: { query:{type:'string',required:true}, yearFrom:{type:'integer'},
                yearTo:{type:'integer'}, maxResults:{type:'integer',max:50},
                sources:{type:'array',items:{enum:['openalex','crossref']}},
                screen:{type:'boolean',default:true} }
  // OpenAlex 主源 + Crossref 辅源；每条候选附 screen rubric 评分并按总分排序
  returns: { ok, query, count, candidates:[{ doi,title,venue,year,authors,citedByCount,
             oaStatus,oaUrl,topics[],type,source,
             screen:{ total,grade:'core|important|reference',breakdown:{venue,topic,lexicon,quality,freshness,availability},reasons[] } }] }

pm_literature_screen
  parameters: { candidates:{type:'array',required:true,items:{doi,title,venue,year,citedByCount,oaStatus,oaUrl,topics,abstract}} }
  // 离线确定性 rubric（G013 内联表；G014 外提配置+校准）
  returns: { ok, count, candidates:[候选+screen] }   // 按 total 降序

pm_literature_download
  parameters: { doi:{type:'string',required:true}, targetPath:{type:'string'} }  // 默认 literature/，workspace 围栏
  // OA 链 arXiv→OpenAlex→Unpaywall→Crossref；出口主机白名单+DNS 全局校验；不绕过付费墙
  returns: { ok, status:'DOWNLOADED|OA_LINK_ONLY|CAMPUS_REQUIRED|CLOUDFLARE_CHALLENGE|MANUAL_REQUIRED', doi, file,
             landingUrl, attempts[], manifestEntry, manifestDeduped }
  // attempts[] 每项含 source/transport(proxy|direct)/status/bytes/challenge；
  // Cloudflare 挑战 ≠ 付费墙，可用真实浏览器过 Turnstile 或改走 OA 仓库副本
  // 每次调用（含失败态）追加 literature-manifest.jsonl；DOWNLOADED 按 doi 幂等去重
```

安全边界：egress 仅允许固定学术 API/出版商主机白名单；scheme http/https；每跳重定向全量重校验；
50MiB/8 跳/45s 上限；路径含 `..` 段直接拒绝，写盘前 realpath+commonpath 包含检查。

### 2.9 高分子仿真（真实引擎，docs 10）

Layer A 解析物性（常驻）——结果自动归档并登记证据（payload 标记 simulation=true）：

```ts
pm_sim_chain_mechanics
  parameters: { projectId, model:{enum:['fjc','wlc'],required}, contourNm:{required},
                temperatureK:{required}, segmentNm?, persistenceNm?,
                probeForcePn?, probeExtensionNm?, gridPoints?, …evidence/record }
  returns: { simulation:{status,model,curve|probe,definitions}, evidence?, artifactPath?, deduped? }

pm_sim_rubber_elasticity
  parameters: { projectId, mode:{enum:['uniaxial','biaxial'],required}, shearModulusMPa:{required},
                linksPerChain:{required}, stretchX?, stretchY?, maxStretch?, gridPoints?, … }
  returns: { simulation:{lambdaChain,beta,stressTrueMPa,workPerVolMPa,neoHookeanRefMPa,path}, … }

pm_sim_viscoelastic
  parameters: { projectId, part:{enum:['rouse','shift'],required},
                rouse:{beadsPerChain,kuhnLengthNm,frictionPerBead,chainNumberDensity,temperatureK} |
                shift:{shiftModel:{enum:['wlf','vft']},referenceTemperatureK,temperaturesK,c1?,c2K?,vftTinfK?}, … }
  returns: { simulation:{tau1S,tauModesS,G0Pa,modulus} | {shift:{temperatureK,log10aT,aT}}, … }

pm_sim_chain_stats
  parameters: { projectId, beadsPerChain:{required}, kuhnLengthNm:{required}, stretchX?, stretchY?, stretchZ?, … }
  returns: { simulation:{size:{radiusOfGyrationNm,…},orientation:{lambdaChain,meanCos2X,orientationF}}, … }

pm_sim_crystallization
  parameters: { projectId, dataPath:{required}, timeColumn?, crystallinityColumn?, … }
  returns: { simulation:{n,K,halfTimeS,fit:{rmse,r2}}, … }   // 对照 WAXS 结晶度时序

pm_sim_flory_huggins
  parameters: { projectId, n1/n2:{required}, chi | chiA+chiB+temperatureK, phi?, gridPoints?, … }
  returns: { simulation:{chi,spinodalChi,critical:{phiCritical,chiCritical},verdict}, … }

pm_sim_tg_blend
  parameters: { projectId, part:{enum:['fox-flory-fit','fox-flory-predict','gordon-taylor'],required},
                fit:{dataPath,massColumn?,tgColumn?} | predict:{tgInfinityK,constantK,predictMolarMass} |
                blend:{weight1,tg1K,weight2,tg2K,kConstant?}, … }
  returns: { simulation:{TgInfinityK,K,fit} | {TgK} | {TgBlendK,inputs}, … }

pm_sim_diffusion
  parameters: { projectId, part:{enum:['arrhenius','vrentas-duda'],required},
                arrhenius:{dataPath,temperatureColumn?,diffusivityColumn?} |
                vrentas-duda:{d0,activationJPerMol,omega1,v1Star,k11,k21K,tg1K,k12,k22K,tg2K,gamma?}, … }
  returns: { simulation:{D0,EaJPerMol,fit} | {D1,freeVolumeOverGamma}, … }
```
仿真纪律：预测 ≠ 实测；claimSupport 必须写明模型与参数；预测-实测一致性由 pm_gate_check 的 sim-vs-measurement 检查裁决。

pm_waxs_analyze / pm_ftir_analyze / pm_saxs_analyze / pm_hermans_analyze
  parameters: { projectId:{type:'string',required:true}, dataPath:{type:'string',required:true},
                xColumn/yColumn/…:{type:'string'}, record:{type:'boolean'},
                claimSupport/polarity/strength:{…} }
  returns: { analysis:{…}, evidence, artifactPath, deduped }   // 归档并自动登记证据
```

---

## 3. Host 服务（Client/UI 调用）

```ts
interface PmProjects  { create(i):Promise<Project>; list():Promise<Project[]>; get(id):Promise<Project|null>;
                        update(id, patch, rev?):Promise<Project>; archive(id):Promise<void>; linkWorkspace(id,path):Promise<void> }
interface PmEvidence  { record(i):Promise<{evidence,deduped}>; query(q):Promise<Page<Evidence>>;
                        get(id):Promise<Evidence|null>; verify(id):Promise<VerifyResult> }
interface PmHypotheses{ propose(i):Promise<Hypothesis>; transition(i):Promise<Hypothesis>;
                        list(projectId,f?):Promise<Hypothesis[]>; get(id):Promise<Hypothesis|null> }
interface PmMechanism { upsertNode(i); upsertEdge(i); neighbors(id,hops); pathSearch(i);
                        queryByCondition(i); attachEvidence(edgeId,evidenceId); get(id) }
interface PmModels    { list(f?); describe(id); validate(id); fit(i) }
interface PmKnowledge { propose(i); review(i); query(q); get(id); supersede(id,byId) }
interface PmGate      { evaluate(kind,payload):Promise<GateVerdict> }
interface PmScience   { caeRun(i); caeStudy(i); opticsAnalyze(i); characterization(kind,i) }
```

**事件**（UI 订阅）：

```ts
'pm/project/changed' | 'pm/evidence/added' | 'pm/hypothesis/changed'
'pm/mechanism/changed' | 'pm/knowledge/changed' | 'pm/job/progress'
```

## 4. HTTP 降级路由

| 方法 | 路径 | Body | 响应 |
| --- | --- | --- | --- |
| GET | `/pm/overview` | — | `{ok,data:{projects,totals,cae}}`（首页脉冲；只读聚合） |
| GET | `/pm/projects` | — | `{ok,data:Project[]}` |
| POST | `/pm/projects` | `{title,question,domain}` | `{ok,data:Project}` |
| GET | `/pm/projects/:id` | — | `{ok,data:Project}` |
| GET | `/pm/projects/:id/evidence?polarity=&kind=&limit=` | — | `{ok,data:Page}` |
| POST | `/pm/evidence` | `EvidenceInput` | `{ok,data:{evidence,deduped}}` |
| POST | `/pm/hypotheses` | `HypothesisInput` | `{ok,data}` |
| POST | `/pm/hypotheses/:id/transition` | `{to,rationale,evidenceIds,expectedRevision}` | `{ok,data}` |
| GET | `/pm/mechanism/:projectId/query?question=&conditions=` | — | `{ok,data}` |
| POST | `/pm/mechanism/edge` | `EdgeInput` | `{ok,data}` |
| POST | `/pm/knowledge` | `CardInput` | `{ok,data}` |
| POST | `/pm/knowledge/:id/review` | `{decision,rationale}` | `{ok,data}` |
| POST | `/pm/gate/check` | `{kind,projectId,payload}` | `{ok,data}` |
| POST | `/pm/science/cae/run` | `CaeRunInput` | `{ok,data}` |
| GET | `/pm/jobs/:jobId` | — | `{ok,data:{status,progress,result?}}` |
| GET | `/pm/events`（SSE） | — | `text/event-stream` |

**安全**：所有写路由校验来源（同源 + DSH 会话令牌）；路径参数 `projectId` 必须在白名单目录内解析，禁止 `..`；`artifactPath` 只接受项目根内路径。

## 5. MCP Server 声明（`cordis.patch.yml`）

```yaml
- insert:
  - id: pm-science-mcp
    name: '@deepseek-ai/dsh-mcp-client'
    config:
      serverName: pm_science
      transport: stdio
      command: '{{python}}'                 # 由桌面 primary-runtime 提供
      args: ['-I', '-m', 'pm_science.server']
      env: { PM_PROJECT_ROOT: '{{dshHome}}/pm' }
      toolCallTimeoutMs: 600000             # MD 长任务
      failOnStartupError: false              # 引擎缺失不阻断 Host
```

工具暴露为 `mcp__pm_science__<tool>`；`pm-research` 的 `pm_sim_*` 工具是**语义化包装**（固定参数、单位、错误归一），避免上层直接依赖 MCP 原始名。

## 6. 工具权限矩阵（服务端强制）

| 工具 \ Preset | scientist | physicist | characterization | modeler | literature | reviewer |
| --- | :-: | :-: | :-: | :-: | :-: | :-: |
| pm_project_create | ✓ | — | — | — | — | — |
| pm_evidence_record | — | ✓ | ✓ | ✓ | ✓ | — |
| pm_evidence_query/verify | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| pm_hypothesis_propose | ✓ | ✓ | — | ✓ | — | — |
| pm_hypothesis_transition | ✓ | — | — | — | — | — |
| pm_hypothesis_query | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| pm_mechanism_query | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| pm_mechanism_propose_edge | ✓ | ✓ | — | — | — | — |
| pm_mechanism_import_seed | ✓ | — | — | — | — | — |
| pm_waxs_analyze | ✓ | — | ✓ | — | — | — |
| pm_ftir_analyze | ✓ | — | ✓ | — | — | — |
| pm_saxs_analyze | ✓ | — | ✓ | — | — | — |
| pm_saxs_pro | ✓ | ✓ | ✓ | — | — | — |
| pm_dsc_analyze | ✓ | ✓ | ✓ | — | — | — |
| pm_tga_analyze | ✓ | ✓ | ✓ | — | — | — |
| pm_dma_analyze | ✓ | ✓ | ✓ | — | — | — |
| pm_nucleation_analyze | ✓ | ✓ | ✓ | ✓ | — | — |
| pm_arrhenius_fit | ✓ | ✓ | ✓ | ✓ | — | — |
| pm_waxs_index | ✓ | ✓ | ✓ | ✓ | — | — |
| pm_tensile_analyze | ✓ | ✓ | ✓ | — | — | — |
| pm_rheology_analyze | ✓ | ✓ | ✓ | — | — | — |
| pm_import_instrument | ✓ | ✓ | ✓ | — | — | — |
| pm_data_qc | ✓ | ✓ | ✓ | — | — | ✓ |
| pm_fastpath | ✓ | ✓ | ✓ | — | — | — |
| pm_hermans_analyze | ✓ | ✓ | ✓ | — | — | — |
| pm_model_fit | ✓ | ✓ | — | ✓ | — | — |
| pm_mechanism_screen | ✓ | ✓ | — | ✓ | — | — |
| pm_sim_chain_mechanics / viscoelastic / chain_stats | ✓ | ✓ | — | ✓ | — | — |
| pm_sim_rubber_elasticity / flory_huggins / tg_blend / diffusion | ✓ | ✓ | — | ✓ | — | — |
| pm_sim_crystallization | ✓ | — | ✓ | ✓ | — | — |
| pm_sim_md_run | ✓ | ✓ | — | ✓ | — | — |
| pm_literature_read | ✓ | — | — | — | ✓ | — |
| pm_literature_extract | ✓ | — | — | — | ✓ | — |
| pm_literature_search / screen / download | ✓ | — | — | — | ✓ | — |
| pm_knowledge_propose | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| pm_knowledge_review | — | — | — | — | — | ✓ |
| pm_gate_check | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

实现方式：工具全局注册，`authorize()` 从 **Agent 的实时 preset 绑定**（`agentPresets.composedPreset`，回退 session header）解析身份并查上表；模型传入的 `preset` 参数只能作为无 Agent 上下文时的兜底，不能覆盖真实身份。

## 7. 契约测试要求

每个工具至少 3 个用例（`plugins/pm-research/tests/tools/`）：

1. **正常路径**：合法输入 → 期望输出形状。
2. **非法输入**：越界/缺字段/错枚举 → `INVALID_ARGUMENT` + `hint`。
3. **权限拒绝**：以错误 preset 上下文调用 → `PERMISSION_DENIED`。

不变量测试（`packages/pm-core/tests/`）：证据哈希不可改、假设状态机非法迁移被拒、`established` 边缺证据被降级、知识卡批准必须带 reviewer。
