import fs from 'node:fs'

const ROOT = 'D:/pm-acceptance/ga-6curve-2026-12-03/polymer-research-2026-12-05'
const anchors = JSON.parse(fs.readFileSync(`${ROOT}/analysis/paper-anchors-vitrimer.json`, 'utf8'))
const FAST = fs.existsSync(`${ROOT}/reports/fastpath-vitrimer/fastpath-summary.json`)
  ? `${ROOT}/reports/fastpath-vitrimer`
  : `${ROOT}/reports/fastpath-vitrimer-local`
const summary = JSON.parse(fs.readFileSync(`${FAST}/fastpath-summary.json`, 'utf8'))
const byId = Object.fromEntries(summary.curves.map(c => [c.id, c]))
const AGENT = { C10: { n: 2.07163, halfMin: 885.56, r2: 0.979757 }, C12: { n: 2.00573, halfMin: 74.09, r2: 0.975044 } }

function csv(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  const lines = text.split(/\r?\n/).filter(line => line.trim() !== '')
  const header = lines[0].split(',').map(cell => cell.trim())
  const rows = lines.slice(1).map(line => line.split(',').map(cell => Number(cell.trim())))
  return { header, rows }
}
function column(file, xName, yName) {
  const { header, rows } = csv(file)
  const xi = header.indexOf(xName); const yi = header.indexOf(yName)
  return rows.filter(row => Number.isFinite(row[xi]) && Number.isFinite(row[yi])).map(row => [row[xi], row[yi]])
}
function sample(points, max = 180) {
  if (points.length <= max) return points
  const step = Math.ceil(points.length / max)
  const out = []
  for (let i = 0; i < points.length; i += step) out.push(points[i])
  out.push(points[points.length - 1])
  return out
}
function fmt(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—'
  const number = Number(value)
  return Math.abs(number) >= 1000 ? number.toLocaleString('en-US', { maximumFractionDigits: 0 }) : number.toFixed(digits)
}
function pct(value, digits = 1) {
  if (value === null || !Number.isFinite(Number(value))) return '—'
  return `${value >= 0 ? '+' : ''}${Number(value).toFixed(digits)}%`
}
function esc(text) { return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }
function pill(verdict) { return `<span class="pill ${verdict.toLowerCase()}">${verdict}</span>` }

const colors = ['#0f766e', '#ea580c', '#2563eb', '#9333ea', '#dc2626', '#0891b2']

function chart({ series, xDomain, yDomain, xLabel, yLabel, width = 720, height = 300, xTicks = 6, yTicks = 5, xTickFormat = v => fmt(v, 0), yTickFormat = v => fmt(v, 2), invertX = false, verticalLines = [] }) {
  const pad = { left: 62, right: 18, top: 18, bottom: 44 }
  const plotW = width - pad.left - pad.right; const plotH = height - pad.top - pad.bottom
  const all = series.flatMap(item => sample(item.points))
  const xs = all.map(p => p[0]); const ys = all.map(p => p[1])
  let x0 = xDomain ? xDomain[0] : Math.min(...xs); let x1 = xDomain ? xDomain[1] : Math.max(...xs)
  let y0 = yDomain ? yDomain[0] : Math.min(...ys); let y1 = yDomain ? yDomain[1] : Math.max(...ys)
  if (x0 === x1) x1 = x0 + 1; if (y0 === y1) y1 = y0 + 1
  const sx = v => invertX ? pad.left + ((x1 - v) / (x1 - x0)) * plotW : pad.left + ((v - x0) / (x1 - x0)) * plotW
  const sy = v => pad.top + plotH - ((v - y0) / (y1 - y0)) * plotH
  const grid = []
  for (let i = 0; i <= yTicks; i += 1) {
    const v = y0 + ((y1 - y0) * i) / yTicks; const y = sy(v)
    grid.push(`<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" class="grid"/>`)
    grid.push(`<text x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="tick">${esc(yTickFormat(v))}</text>`)
  }
  for (let i = 0; i <= xTicks; i += 1) {
    const v = x0 + ((x1 - x0) * i) / xTicks; const x = sx(v)
    grid.push(`<line x1="${x.toFixed(1)}" y1="${pad.top}" x2="${x.toFixed(1)}" y2="${height - pad.bottom}" class="grid"/>`)
    grid.push(`<text x="${x.toFixed(1)}" y="${height - pad.bottom + 16}" text-anchor="middle" class="tick">${esc(xTickFormat(v))}</text>`)
  }
  const paths = series.map((item, index) => {
    const color = item.color ?? colors[index % colors.length]
    const d = sample(item.points).map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join(' ')
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${item.width ?? 1.6}" opacity="${item.opacity ?? 0.9}" stroke-linejoin="round"/>`
  }).join('')
  const vlines = verticalLines.map((line, index) => {
    const x = sx(line.x)
    return `<line x1="${x.toFixed(1)}" y1="${pad.top}" x2="${x.toFixed(1)}" y2="${height - pad.bottom}" stroke="#94a3b8" stroke-dasharray="4 4"/>`
      + `<text x="${(x + 4).toFixed(1)}" y="${pad.top + 11 + index * 11}" class="vlabel">${esc(line.label)}</text>`
  }).join('')
  return `<svg viewBox="0 0 ${width} ${height}" role="img"><rect width="${width}" height="${height}" fill="transparent"/>${grid.join('')}
  <line x1="${pad.left}" y1="${height - pad.bottom}" x2="${width - pad.right}" y2="${height - pad.bottom}" class="axis"/>
  <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${height - pad.bottom}" class="axis"/>${vlines}${paths}
  <text x="${pad.left + plotW / 2}" y="${height - 6}" text-anchor="middle" class="axis-label">${esc(xLabel)}</text>
  <text x="14" y="${pad.top + plotH / 2}" text-anchor="middle" transform="rotate(-90 14 ${pad.top + plotH / 2})" class="axis-label">${esc(yLabel)}</text></svg>`
}
function legend(items) { return `<div class="legend">${items.map(i => `<span><i style="background:${i.color}"></i>${esc(i.label)}</span>`).join('')}</div>` }
function card(title, subtitle, body, extra = '') { return `<section class="card"><header><div><h3>${title}</h3>${subtitle ? `<p>${subtitle}</p>` : ''}</div>${extra}</header>${body}</section>` }
function table(headers, rows) { return `<div class="table-wrap"><table><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` }

// DSC Tm table
const tmRows = []
const tmSeries = []
for (const paper of anchors.dscTm) {
  const paperPoints = [[1, paper.day1], [2, paper.day2], [5, paper.day5], [10, paper.day10]]
  const agentPoints = [[1, byId[`dsc_C10_${paper.rate}C_1d`]?.metrics?.tmC], [2, byId[`dsc_C10_${paper.rate}C_2d`]?.metrics?.tmC], [5, byId[`dsc_C10_${paper.rate}C_5d`]?.metrics?.tmC], [10, byId[`dsc_C10_${paper.rate}C_10d`]?.metrics?.tmC]]
  tmSeries.push({ color: colors[paper.rate === 1 ? 0 : paper.rate === 5 ? 1 : 2], points: paperPoints, opacity: 0.45, width: 1.2 })
  tmSeries.push({ color: colors[paper.rate === 1 ? 0 : paper.rate === 5 ? 1 : 2], points: agentPoints, width: 2 })
  for (let i = 0; i < 4; i += 1) {
    const day = [1, 2, 5, 10][i]
    const paperValue = [paper.day1, paper.day2, paper.day5, paper.day10][i]
    const agentValue = agentPoints[i][1]
    const d = agentValue - paperValue
    const verdict = Math.abs(d) <= 0.5 ? 'MATCH' : Math.abs(d) <= 1 ? 'PARTIAL' : 'GAP'
    tmRows.push([`<strong>${paper.rate} °C/min</strong>`, `${day} d`, fmt(paperValue, 1), fmt(agentValue, 2), `${d >= 0 ? '+' : ''}${d.toFixed(2)} °C`, pill(verdict)])
  }
}
const tmChart = chart({ series: tmSeries, xDomain: [1, 10], yDomain: [38, 66], xLabel: 'Annealing time / day', yLabel: 'Tm / °C', xTicks: 3, yTicks: 6 })

// DSC thermograms
const dscPanels = [1, 5, 20].map((rate, index) => {
  const series = [1, 2, 5, 10].map((day, dayIndex) => ({
    color: colors[dayIndex], points: sample(column(`${ROOT}/data/vitrimer/dsc/C10_${rate}C_${day}d.csv`, 'temperature_C', 'heat_flow_W_g')),
  }))
  return { rate, html: chart({ series, xDomain: [25, 70], xLabel: 'Temperature / °C', yLabel: 'Heat flow / W·g⁻¹', width: 380, height: 250 }), legend: legend([1, 2, 5, 10].map((day, i) => ({ label: `${day} d`, color: colors[i] }))) }
})

// WAXS
const waxsRows = []
const waxsSeries = { C10: [], C12: [] }
for (const sampleName of ['C10', 'C12']) {
  for (const state of ['melt', '1 day', '150 days', 'annealed']) {
    const id = `waxs_${sampleName}_${state}`
    const file = `${FAST}/curves/${id}.json`
    const result = JSON.parse(fs.readFileSync(file, 'utf8'))
    const peaks = result.peaks ?? []
    const main = peaks.reduce((best, peak) => (peak.amplitude ?? 0) > (best.amplitude ?? 0) ? peak : best, peaks[0] ?? {})
    const q = main.qPeakNmInv
    const dev = q ? ((q - anchors.waxs.mainPeakNmInv) / anchors.waxs.mainPeakNmInv) * 100 : null
    let verdict = '—'
    if (q) verdict = Math.abs(dev) <= 5 ? 'MATCH' : Math.abs(dev) <= 10 ? 'PARTIAL' : 'GAP'
    waxsRows.push([`<strong>${sampleName}</strong>`, state, peaks.length, fmt(q, 3), fmt(main.dNm, 4), fmt(main.fwhmNmInv, 3), pct(dev), state === 'melt' ? `${pill(verdict)} <small>halo</small>` : pill(verdict)])
    waxsSeries[sampleName].push({ color: colors[['melt', '1 day', '150 days', 'annealed'].indexOf(state)], points: sample(column(`${ROOT}/data/vitrimer/waxs/${sampleName}_${state.replace(/ /g, '_')}.csv`, 'q_nm^-1', 'intensity')) })
  }
}
const waxsCharts = ['C10', 'C12'].map(sampleName => chart({
  series: waxsSeries[sampleName], xDomain: [10, 23], xLabel: 'q / nm⁻¹', yLabel: 'Intensity (shifted)', width: 520, height: 280,
  yTickFormat: value => fmt(value, 0),
  verticalLines: [{ x: 15, label: '15 nm⁻¹' }],
}))

// Avrami table + chart
const avramiRows = []
const avramiCharts = []
for (const sampleName of ['C10', 'C12']) {
  const paper = anchors.avrami[sampleName].halfTimeMin
  const tool = AGENT[sampleName].halfMin
  const d = ((tool - paper) / paper) * 100
  const verdict = Math.abs(d) <= 10 ? 'MATCH' : Math.abs(d) <= 20 ? 'PARTIAL' : 'GAP'
  avramiRows.push([`<strong>${sampleName}</strong>`, fmt(paper, 0), fmt(tool, 1), pct(d), fmt(AGENT[sampleName].n, 3), fmt(AGENT[sampleName].r2, 4), pill(verdict)])
  const rows = csv(`${ROOT}/data/vitrimer/avrami/${sampleName}.csv`).rows
  const points = rows.filter(r => r[1] > 0 && r[1] < 1).map(r => [Math.log10(r[0]), r[1]])
  const n = AGENT[sampleName].n
  const K = Math.log(2) / Math.pow(AGENT[sampleName].halfMin * 60, n)
  const fit = []
  const minLog = Math.min(...points.map(p => p[0])); const maxLog = Math.max(...points.map(p => p[0]))
  for (let i = 0; i <= 100; i += 1) {
    const logT = minLog + ((maxLog - minLog) * i) / 100
    const t = Math.pow(10, logT)
    fit.push([logT, 1 - Math.exp(-K * Math.pow(t, n))])
  }
  avramiCharts.push(chart({
    series: [{ color: '#94a3b8', points, width: 1.2, opacity: 0.9 }, { color: sampleName === 'C10' ? '#0f766e' : '#ea580c', points: fit, width: 2.4 }],
    xDomain: [Math.floor(minLog), Math.ceil(maxLog)], yDomain: [0, 1], xLabel: 'log₁₀ time / s', yLabel: 'Relative crystallinity',
    xTickFormat: value => `10^${fmt(value, 0)}`,
  }))
}

const counts = { MATCH: 0, PARTIAL: 0, GAP: 0 }
for (const row of [...tmRows, ...waxsRows, ...avramiRows]) {
  const text = row.join(' ')
  if (text.includes('pill match')) counts.MATCH += 1
  else if (text.includes('pill partial')) counts.PARTIAL += 1
  else if (text.includes('pill gap')) counts.GAP += 1
}

const css = `
:root{--ink:#0f172a;--muted:#64748b;--line:#e2e8f0;--bg:#f6f8fb;--card:#fff;--teal:#0f766e;--orange:#ea580c;--red:#dc2626;--amber:#d97706;--shadow:0 10px 30px rgba(15,23,42,.06)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:ui-sans-serif,"Segoe UI","PingFang SC","Microsoft YaHei",system-ui,sans-serif;line-height:1.55}a{color:var(--teal)}
.hero{background:linear-gradient(135deg,#0b2545,#13315c 45%,#0f766e);color:#e8f4f1;padding:54px 48px 42px;position:relative;overflow:hidden}.hero:after{content:"";position:absolute;right:-120px;top:-140px;width:420px;height:420px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,.16),transparent 65%)}
.kicker{font-size:12px;letter-spacing:.18em;text-transform:uppercase;opacity:.8}.hero h1{font-size:40px;line-height:1.1;margin:12px 0 10px;max-width:980px;font-weight:750}.hero p{max-width:960px;color:#cfe3df;font-size:15px;margin:0 0 18px}.badges{display:flex;flex-wrap:wrap;gap:8px}.badge{border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.08);padding:5px 10px;border-radius:999px;font-size:12px;color:#e8f4f1;text-decoration:none}
.wrap{max-width:1240px;margin:0 auto;padding:28px 24px 60px}.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:14px;margin:-34px 0 26px;position:relative;z-index:2}.kpi{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px 18px;box-shadow:var(--shadow)}.kpi b{display:block;font-size:28px;line-height:1.1}.kpi span{font-size:12px;color:var(--muted)}.kpi.match b{color:var(--teal)}.kpi.partial b{color:var(--amber)}.kpi.gap b{color:var(--red)}
.summary{background:linear-gradient(180deg,#fff,#f2fbf9);border:1px solid #cdeae4;border-radius:18px;padding:22px 24px;margin:0 0 26px;box-shadow:var(--shadow)}.summary h2{margin:0 0 8px;font-size:19px}.summary p{margin:0;color:#334155}
.grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px}.grid-3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 18px 14px;box-shadow:var(--shadow);min-width:0}.card header{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;margin-bottom:8px}.card h3{margin:0;font-size:16px}.card header p{margin:2px 0 0;color:var(--muted);font-size:12px}
svg{width:100%;height:auto;display:block}.grid line{stroke:#eef2f7}.axis{stroke:#94a3b8}.tick{font-size:10px;fill:#64748b}.axis-label{font-size:11px;fill:#475569}.vlabel{font-size:9px;fill:#64748b}
.legend{display:flex;flex-wrap:wrap;gap:8px 14px;font-size:11px;color:#475569;margin-top:6px}.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}.mini{font-size:11px;color:var(--muted);margin-bottom:2px}
.table-wrap{overflow:auto;border:1px solid var(--line);border-radius:12px;margin-top:8px}table{border-collapse:collapse;width:100%;font-size:11.5px;min-width:560px}th,td{padding:7px 8px;border-bottom:1px solid #eef2f7;text-align:right;white-space:nowrap}th:first-child,td:first-child{text-align:left}th{background:#f8fafc;color:#475569;font-weight:600;position:sticky;top:0}tr:last-child td{border-bottom:none}
.pill{display:inline-block;border-radius:999px;padding:2px 7px;font-size:10px;font-weight:650}.pill.match{background:#d1fae5;color:#065f46}.pill.partial{background:#fef3c7;color:#92400e}.pill.gap{background:#fee2e2;color:#991b1b}
.note{border-left:3px solid var(--amber);background:#fffbeb;padding:10px 12px;border-radius:8px;color:#78350f;font-size:12px;margin:10px 0}.note.red{border-color:var(--red);background:#fef2f2;color:#7f1d1d}.note.teal{border-color:var(--teal);background:#ecfdf5;color:#134e4a}
.section-title{display:flex;align-items:baseline;gap:12px;margin:30px 0 12px}.section-title h2{font-size:24px;margin:0}.section-title span{color:var(--muted);font-size:13px}.provenance{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 4px}.chip{font-size:11px;color:#334155;background:#f1f5f9;border:1px solid var(--line);border-radius:999px;padding:3px 9px}
ul.clean{margin:8px 0 0 18px;padding:0;color:#334155;font-size:12.5px}ul.clean li{margin:4px 0}footer{color:var(--muted);font-size:11.5px;border-top:1px solid var(--line);margin-top:30px;padding-top:14px}
@media(max-width:980px){.kpis{grid-template-columns:repeat(2,1fr)}.grid,.grid-3{grid-template-columns:1fr}.hero{padding:40px 24px 34px}.hero h1{font-size:30px}}
`

const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>乙烯 vitrimer 结晶：论文复现与适用性评估</title><style>${css}</style></head><body>
<header class="hero"><div class="kicker">PolyMechanism Studio 2.6.0 · polymer research case · 2026-12-05</div>
<h1>乙烯 vitrimer 结晶<br/>论文复现与智能体适用性评估</h1>
<p>New case：Frontiers in Soft Matter 2023 乙烯 vitrimer 的 DSC 退火/升温速率实验、WAXS 晶型峰与 Avrami 动力学。20 条曲线 + 2 个 Avrami 拟合，逐项对照论文 Figure 4 / 正文。</p>
<div class="badges"><a class="badge" href="https://doi.org/10.3389/frsfm.2023.1208777" target="_blank">Frontiers in Soft Matter 2023</a><span class="badge">Zenodo 8008831 · CC-BY-4.0</span><span class="badge">项目 PR-24-3f90</span></div></header>
<main class="wrap">
<div class="kpis"><div class="kpi"><b>${summary.curveCount}</b><span>fastpath 曲线（12 DSC + 8 WAXS）</span></div><div class="kpi match"><b>${counts.MATCH}</b><span>MATCH</span></div><div class="kpi partial"><b>${counts.PARTIAL}</b><span>PARTIAL</span></div><div class="kpi gap"><b>${counts.GAP}</b><span>GAP</span></div><div class="kpi"><b>2</b><span>Avrami 拟合（C10/C12）</span></div></div>
<div class="summary"><h2>结论先行</h2>
<p><strong>能直接投入使用的部分：</strong>DSC 的 Tm 与退火/升温速率趋势——12/12 在 0.56 °C 内；WAXS 主峰位——6 个结晶态全部落在 15–16.4 nm⁻¹（±10%）；Avrami 半结晶时间——C10 886 min vs 830（+6.7% MATCH），C12 74 min vs 63（+17.6% PARTIAL）。</p>
<p style="margin-top:8px"><strong>不能直接当作结论的部分：</strong>这 12 条 DSC 是图件导出、基线平移/截断，绝对 ΔHm 与结晶度不可靠；WAXS 是 shifted intensity 且只有 q≥10 nm⁻¹，不能算结晶度指数；NMR 的绝对结晶度/晶体 perfection、DMA/TGA/Arrhenius 不在工具面内。另有两条工程边界：WAXS 的 QC 8/8 FAIL 是 SAXS 量程判据套在 WAXS q 上（假 FAIL）；本 preset 的 <code>pm_evidence_record</code> 被拒绝，fastpath 能自动登记但手工证据写入不可用。</p>
<p style="margin-top:8px"><strong>机制层：</strong>唯象趋势成立（Tm 随退火上升、随升温速率上升），但 <code>pm_gate_check</code> 对“退火→完善度→Tm”返回 block（未排除竞争假设）；本轮只能记为 HYPOTHESIS，不能记为已证。</p>
<p style="margin-top:8px"><strong>适用性判断：</strong>对“高分子结晶/退火/晶型”的<strong>表征复现</strong>已可用（B+，条件性投产）；对需要 NMR/DMA/TGA/Arrhenius 或全自动机理发现的<strong>独立研究</strong>还不行。</p></div>

<div class="section-title"><h2>01 · DSC：Tm 与退火/升温速率</h2><span>Figure 4 · 12 个论文锚点</span></div>
<div class="provenance"><span class="chip">C10，1/5/20 °C/min</span><span class="chip">1/2/5/10 天退火</span><span class="chip">W/g 图件导出</span><span class="chip">fastpath 12/12 OK</span></div>
<div class="grid">${card('Tm vs 退火时间', '细线=论文，粗线=工具；同色对应同一升温速率', tmChart, legend([{ label: '1 °C/min', color: '#0f766e' }, { label: '5 °C/min', color: '#ea580c' }, { label: '20 °C/min', color: '#2563eb' }]))}${card('怎么读这张图', '本轮的关键不是“跑通”，而是峰位是否可核查', `<ul class="clean"><li><strong>横轴：</strong>20 °C 等温结晶后的退火天数（1/2/5/10 d）。</li><li><strong>三组颜色：</strong>1 / 5 / 20 °C/min 升温；细线是论文 Figure 4，粗线是工具。</li><li><strong>两条趋势：</strong>同色随天数上升；同一天数下升温越快 Tm 越高（superheating）。</li><li><strong>结论：</strong>12/12 在 0.56 °C 内，这是本轮最稳、可直接投产的链路。</li></ul>`)}</div>
${card('DSC 热流曲线（局部放大）', 'C10，1/5/20 °C/min 三组；每组 1/2/5/10 天；纵轴各自独立，避免不同速率的基线偏移互相压扁', `<div class="grid-3">${dscPanels.map(p => `<div><div class="mini">${p.rate} °C/min</div>${p.html}${p.legend}</div>`).join('')}</div>`)}
${card('Tm 逐项对照（12 项）', '判定：|Δ|≤0.5 °C MATCH；0.5–1.0 PARTIAL；>1 GAP', table(['升温速率', '退火', '论文 Tm / °C', '工具 Tm / °C', '偏差', '判定'], tmRows))}
<div class="note teal"><strong>机制核对：</strong>12/12 支持“Tm 随退火时间上升”；同一天数下 1→5→20 °C/min 的 Tm 依次升高，支持论文的超热（superheating）现象。峰位是这条链最稳的量。</div>
<div class="note red"><strong>ΔHm 不用于判定：</strong>图件导出的热流基线被平移/截断，绝对 ΔHm 随升温速率明显漂移（1 天：20.8 / 44.0 / 12.3 J/g），不能拿来算结晶度；趋势也非单调：1→5 天 3/3 上升，5→10 天 2/3 回落（1 °C/min −2%，5 °C/min −12%，20 °C/min +6%）；20 °C/min 的 1 天点还检出冷结晶 10.2 J/g，净值只有 2.1 J/g。只记 PARTIAL，不进入主表。</div>

<div class="section-title"><h2>02 · WAXS：晶型峰位</h2><span>Figure 3 · C10/C12 的 melt / 1 day / 150 days / annealed</span></div>
${card('WAXS 主峰位（8 条：6 结晶态 + 2 melt halo）', '判定：与 15 nm⁻¹ 比 ±5% MATCH、±10% PARTIAL；melt 为 halo，仅作参考', table(['样品', '状态', '峰数', '主峰 q / nm⁻¹', 'd / nm', 'FWHM', '偏差 vs 15', '判定'], waxsRows))}
<div class="grid">${card('C10 WAXS', 'shifted intensity；竖线 15 nm⁻¹', waxsCharts[0], legend([{ label: 'melt', color: colors[0] }, { label: '1 day', color: colors[1] }, { label: '150 days', color: colors[2] }, { label: 'annealed', color: colors[3] }]))}${card('C12 WAXS', 'shifted intensity；竖线 15 nm⁻¹', waxsCharts[1], legend([{ label: 'melt', color: colors[0] }, { label: '1 day', color: colors[1] }, { label: '150 days', color: colors[2] }, { label: 'annealed', color: colors[3] }]))}</div>
<div class="note"><strong>判定：</strong>6 个结晶态的主峰 15.18–16.45 nm⁻¹，3 MATCH / 3 PARTIAL；melt 的 14.1 nm⁻¹ 是宽 halo，仅作参考（2 条 PARTIAL）。工具能识别“有晶峰/峰位量级/退火后峰形变化”，但 shifted intensity + 截断 q 范围不足以计算绝对结晶度。</div>
<div class="note red"><strong>WAXS QC 假 FAIL：</strong>8/8 曲线的 QC 都是 FAIL，唯一失败项是 SAXS 量程判据 [1e-4, 20] nm⁻¹，而 WAXS q 到 22.7 nm⁻¹；峰位本身可用，但这条误判不修，WAXS 通道不能进常规生产。</div>

<div class="section-title"><h2>03 · Avrami：半结晶时间</h2><span>Figure 2 · C10/C12 的 f_c(t)，0.05&lt;X&lt;0.85 窗口</span></div>
<div class="grid">${card('C10 Avrami', `n=${fmt(AGENT.C10.n, 3)}；t½=${fmt(AGENT.C10.halfMin, 1)} min；论文 830 min`, avramiCharts[0], legend([{ label: 'f_c(t) 数据', color: '#94a3b8' }, { label: 'Avrami 拟合', color: '#0f766e' }]))}${card('C12 Avrami', `n=${fmt(AGENT.C12.n, 3)}；t½=${fmt(AGENT.C12.halfMin, 1)} min；论文 63 min`, avramiCharts[1], legend([{ label: 'f_c(t) 数据', color: '#94a3b8' }, { label: 'Avrami 拟合', color: '#ea580c' }]))}</div>
${card('Avrami 逐项对照（2 项）', '判定：t½ ±10% MATCH、±20% PARTIAL；论文明确只报告 t½，不讨论 n', table(['样品', '论文 t½ / min', '工具 t½ / min', '偏差', '工具 n', '拟合 R²', '判定'], avramiRows))}
<div class="note"><strong>关键边界：</strong>Avrami 工具默认对全部数据点拟合时，C10/C12 会得到 1747/295 min（严重偏离）；只有先裁 0.05&lt;X&lt;0.85 才得到 886/74 min。工具目前没有 fit-window 参数，需要人工预处理——这是“条件性可用”的核心原因。</div>

<div class="section-title"><h2>04 · 高分子研究适配性判断</h2><span>能不能投入使用，而不是“跑通了没有”</span></div>
<div class="grid">${card('可投入（有直接证据）', '本轮 22 项数值对照（Tm 12 + WAXS 8 + Avrami 2）', `<ul class="clean"><li><strong>DSC 峰温/退火趋势：</strong>12/12 在 0.56 °C 内，可支撑 Figure 4 与 superheating 结论。</li><li><strong>WAXS 峰位：</strong>6 个结晶态全部 ≤10%，可做晶型/峰位筛查。</li><li><strong>Avrami t½：</strong>带 0.05–0.85 窗口后 2/2 在 18% 内。</li><li><strong>批量通道：</strong>DSC/FTIR/拉伸/WAXS/SAXS/流变 + fastpath 自动登记，对常规表征论文复现够用。</li></ul>`)}${card('不可投入 / 必须补', '产品边界', `<ul class="clean"><li><strong>WAXS QC 假 FAIL：</strong>SAXS 量程判据 [1e-4,20] nm⁻¹ 套在 WAXS 数据（q 到 22.7），8/8 FAIL；不修则 WAXS 不能进常规生产。</li><li><strong>证据写入：</strong>本 preset 的 <code>pm_evidence_record</code> 返回 PERMISSION_DENIED；fastpath 自动登记可用，手工证据链不可用。</li><li><strong>机制判别：</strong><code>pm_gate_check</code> 返回 block；NMR M₂/绝对结晶度、晶型 hkl 指标化缺失，因果链不能下结论。</li><li><strong>NMR / DMA / TGA / Arrhenius：</strong>没有对应分析器；Figure 1a 的 relaxation 不能复现。</li><li><strong>ΔHm 绝对量 / Avrami fit window / 导入器：</strong>基线截断、缺窗口参数、Figure CSV 不在自动识别范围。</li></ul>`)}</div>
${card('总体评分', '面向“高分子研究”的适配度', `<div class="note teal"><strong>B+ / 条件性投产：</strong>作为“高分子表征与论文复现的专家助手”，DSC 峰温、WAXS 峰位、拉伸/流变/FTIR 与批量通道已经能直接产出可核查结果；作为“独立完成高分子机理研究”的智能体，还缺 NMR/DMA/TGA/Arrhenius、WAXS 专用 QC、hkl 指标化与自动 fit-window，<strong>能复现“发生了什么”，还不能独立证明“为什么”</strong>（pm_gate_check 对机制假设返回 block）。</div><div class="note"><strong>建议的下一步：</strong>① WAXS 独立 QC 预设（q 上限 ≥30 nm⁻¹）；② Avrami/动力学工具增加 fit-window 与 plateau 裁剪；③ DSC 宽峰基线 + ΔHm0；④ NMR/DMA/TGA 与 Figure CSV 导入适配；⑤ 给 characterization preset 开放 pm_evidence_record；⑥ 把“工具能证/不能证”的边界写进专家 prompt。</div>`)}
${card('产物路径', '工作区 polymer-research-2026-12-05', `<ul class="clean"><li>智能体报告：<code>reports/vitrimer-vs-paper-agent.html</code>；对照表：<code>reports/vitrimer-vs-paper/comparison.md</code> / <code>.csv</code></li><li>fastpath 汇总：<code>reports/fastpath-vitrimer/fastpath-summary.json</code>；报告：<code>reports/fastpath-vitrimer/vitrimer-fastpath.html</code></li><li>Avrami 输入：<code>data/vitrimer/avrami/C10.csv</code>、<code>C12.csv</code></li><li>论文/数据：<code>raw/ethylene-vitrimer/preprint.pdf</code>、<code>data.zip</code>；锚点：<code>analysis/paper-anchors-vitrimer.json</code></li><li>本页：<code>vitrimer-research-report.html</code>；智能体会话：<code>session-vitrimer.txt</code></li></ul>`)}
<footer>PolyMechanism Studio 2.6.0 · 2026-12-05 · 22 项数值对照：MATCH ${counts.MATCH} / PARTIAL ${counts.PARTIAL} / GAP ${counts.GAP}。DSC Tm、WAXS 峰位来自 fastpath 标量/曲线 JSON；Avrami 来自 pm_sim_crystallization 同口径计算；未使用论文图片反推。</footer>
</main></body></html>`

fs.writeFileSync(`${ROOT}/vitrimer-research-report.html`, html, 'utf8')
console.log(JSON.stringify({ out: `${ROOT}/vitrimer-research-report.html`, bytes: html.length, counts, curves: summary.curveCount }))
