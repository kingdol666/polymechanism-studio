import fs from 'node:fs'
import path from 'node:path'

const ROOT = 'D:/pm-acceptance/ga-6curve-2026-12-03/paper-repro-2026-12-04'
const WS = 'D:/pm-acceptance/ga-6curve-2026-12-03'
const anchors = JSON.parse(fs.readFileSync(`${ROOT}/analysis/paper-anchors.json`, 'utf8'))
const ppcf = JSON.parse(fs.readFileSync(`${ROOT}/reports/fastpath-agent/fastpath-summary.json`, 'utf8'))
const secondary = JSON.parse(fs.readFileSync(`${ROOT}/reports/fastpath-secondary/fastpath-summary.json`, 'utf8'))
const ppcfById = Object.fromEntries(ppcf.curves.map(c => [c.id, c]))
const secById = Object.fromEntries(secondary.curves.map(c => [c.id, c]))

function csv(file) {
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
  const lines = text.split(/\r?\n/).filter(line => line.trim() !== '')
  const header = lines[0].split(',').map(cell => cell.trim())
  const rows = lines.slice(1).map(line => line.split(',').map(cell => Number(cell.trim())))
  return { header, rows }
}
function column(file, xName, yName) {
  const { header, rows } = csv(file)
  const xi = header.indexOf(xName)
  const yi = header.indexOf(yName)
  if (xi < 0 || yi < 0) throw new Error(`${file}: missing ${xName}/${yName} in ${header.join(',')}`)
  return rows.filter(row => Number.isFinite(row[xi]) && Number.isFinite(row[yi])).map(row => [row[xi], row[yi]])
}
function sample(points, max = 170) {
  if (points.length <= max) return points
  const step = Math.ceil(points.length / max)
  const out = []
  for (let i = 0; i < points.length; i += step) out.push(points[i])
  if (out[out.length - 1] !== points[points.length - 1]) out.push(points[points.length - 1])
  return out
}
function median(values) {
  const data = values.filter(value => Number.isFinite(value)).sort((a, b) => a - b)
  if (data.length === 0) return null
  const middle = Math.floor(data.length / 2)
  return data.length % 2 === 1 ? data[middle] : (data[middle - 1] + data[middle]) / 2
}
function mean(values) {
  const data = values.filter(value => Number.isFinite(value))
  return data.length === 0 ? null : data.reduce((sum, value) => sum + value, 0) / data.length
}
function rangeText(values, digits = 0) {
  const data = values.filter(value => Number.isFinite(value))
  if (data.length === 0) return '—'
  return `${fmt(Math.min(...data), digits)} – ${fmt(Math.max(...data), digits)}`
}
function fmt(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—'
  const number = Number(value)
  if (Math.abs(number) >= 1000) return number.toLocaleString('en-US', { maximumFractionDigits: 0 })
  return number.toFixed(digits)
}
function pct(value, digits = 1) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—'
  const number = Number(value)
  return `${number >= 0 ? '+' : ''}${number.toFixed(digits)}%`
}
function deviation(agent, paper) {
  if (agent === null || agent === undefined || !Number.isFinite(Number(agent)) || !paper) return null
  return ((Number(agent) - Number(paper)) / Number(paper)) * 100
}
function esc(text) {
  return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function pill(verdict) {
  const key = verdict.toLowerCase()
  return `<span class="pill ${key}">${verdict}</span>`
}
function verdictFor(dev, match = 10, partial = 20) {
  if (dev === null || dev === undefined || !Number.isFinite(dev)) return 'GAP'
  const abs = Math.abs(dev)
  if (abs <= match) return 'MATCH'
  if (abs <= partial) return 'PARTIAL'
  return 'GAP'
}

const colors = ['#0f766e', '#ea580c', '#2563eb', '#9333ea', '#dc2626', '#0891b2', '#65a30d', '#db2777', '#475569', '#b45309']

function chart({
  series, xDomain, yDomain, xLabel, yLabel, invertX = false, width = 720, height = 300,
  xTicks = 6, yTicks = 5, xTickFormat = value => fmt(value, 0), yTickFormat = value => fmt(value, 2),
  verticalLines = [], markers = true, yZero = false,
}) {
  const pad = { left: 62, right: 18, top: 18, bottom: 44 }
  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom
  const all = series.flatMap(item => sample(item.points))
  const xs = all.map(point => point[0])
  const ys = all.map(point => point[1])
  let x0 = xDomain ? xDomain[0] : Math.min(...xs)
  let x1 = xDomain ? xDomain[1] : Math.max(...xs)
  let y0 = yDomain ? yDomain[0] : Math.min(...ys)
  let y1 = yDomain ? yDomain[1] : Math.max(...ys)
  if (yZero) { y0 = 0; y1 = Math.max(y1, 0) }
  if (x0 === x1) x1 = x0 + 1
  if (y0 === y1) y1 = y0 + 1
  const sx = value => invertX
    ? pad.left + ((x1 - value) / (x1 - x0)) * plotW
    : pad.left + ((value - x0) / (x1 - x0)) * plotW
  const sy = value => pad.top + plotH - ((value - y0) / (y1 - y0)) * plotH
  const grid = []
  for (let i = 0; i <= yTicks; i += 1) {
    const value = y0 + ((y1 - y0) * i) / yTicks
    const y = sy(value)
    grid.push(`<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" class="grid"/>`)
    grid.push(`<text x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="tick">${esc(yTickFormat(value))}</text>`)
  }
  for (let i = 0; i <= xTicks; i += 1) {
    const value = x0 + ((x1 - x0) * i) / xTicks
    const x = sx(value)
    grid.push(`<line x1="${x.toFixed(1)}" y1="${pad.top}" x2="${x.toFixed(1)}" y2="${height - pad.bottom}" class="grid"/>`)
    grid.push(`<text x="${x.toFixed(1)}" y="${height - pad.bottom + 16}" text-anchor="middle" class="tick">${esc(xTickFormat(value))}</text>`)
  }
  const paths = series.map((item, index) => {
    const points = sample(item.points)
    const color = item.color ?? colors[index % colors.length]
    const d = points.map((point, pointIndex) => `${pointIndex === 0 ? 'M' : 'L'}${sx(point[0]).toFixed(1)},${sy(point[1]).toFixed(1)}`).join(' ')
    return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${item.width ?? 1.6}" opacity="${item.opacity ?? 0.9}" stroke-linejoin="round" stroke-linecap="round"/>`
  }).join('')
  const marks = markers ? series.map((item, index) => {
    if (!item.marker) return ''
    const color = item.color ?? colors[index % colors.length]
    return `<circle cx="${sx(item.marker[0]).toFixed(1)}" cy="${sy(item.marker[1]).toFixed(1)}" r="3.2" fill="${color}" stroke="#fff" stroke-width="1.2"/>`
  }).join('') : ''
  const vlines = verticalLines.map((line, index) => {
    const x = sx(line.x)
    return `<line x1="${x.toFixed(1)}" y1="${pad.top}" x2="${x.toFixed(1)}" y2="${height - pad.bottom}" class="vline" stroke-dasharray="4 4"/>`
      + `<text x="${(x + 4).toFixed(1)}" y="${pad.top + 11 + index * 11}" class="vlabel">${esc(line.label)}</text>`
  }).join('')
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(xLabel)} vs ${esc(yLabel)}">
  <rect x="0" y="0" width="${width}" height="${height}" fill="transparent"/>
  ${grid.join('')}
  <line x1="${pad.left}" y1="${height - pad.bottom}" x2="${width - pad.right}" y2="${height - pad.bottom}" class="axis"/>
  <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${height - pad.bottom}" class="axis"/>
  ${vlines}
  ${paths}
  ${marks}
  <text x="${pad.left + plotW / 2}" y="${height - 6}" text-anchor="middle" class="axis-label">${esc(xLabel)}</text>
  <text x="14" y="${pad.top + plotH / 2}" text-anchor="middle" transform="rotate(-90 14 ${pad.top + plotH / 2})" class="axis-label">${esc(yLabel)}</text>
</svg>`
}
function barChart({ groups, series, yLabel, yDomain, width = 720, height = 300, valueFormat = value => fmt(value, 1) }) {
  const pad = { left: 62, right: 18, top: 30, bottom: 48 }
  const plotW = width - pad.left - pad.right
  const plotH = height - pad.top - pad.bottom
  const y1 = yDomain ? yDomain[1] : Math.max(...series.flatMap(item => item.values)) * 1.15
  const y0 = yDomain ? yDomain[0] : 0
  const groupW = plotW / groups.length
  const barW = Math.min(42, (groupW - 18) / series.length)
  const sy = value => pad.top + plotH - ((value - y0) / (y1 - y0)) * plotH
  const grid = []
  for (let i = 0; i <= 5; i += 1) {
    const value = y0 + ((y1 - y0) * i) / 5
    const y = sy(value)
    grid.push(`<line x1="${pad.left}" y1="${y.toFixed(1)}" x2="${width - pad.right}" y2="${y.toFixed(1)}" class="grid"/>`)
    grid.push(`<text x="${pad.left - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="tick">${esc(fmt(value, 0))}</text>`)
  }
  const bars = groups.map((group, groupIndex) => {
    const center = pad.left + groupW * (groupIndex + 0.5)
    const start = center - (barW * series.length) / 2
    const parts = series.map((item, seriesIndex) => {
      const value = item.values[groupIndex]
      const x = start + seriesIndex * barW
      const y = sy(value)
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(barW - 3).toFixed(1)}" height="${(sy(0) - y).toFixed(1)}" rx="3" fill="${item.color}" opacity="0.9"/>`
        + `<text x="${(x + (barW - 3) / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" class="bar-label">${esc(valueFormat(value))}</text>`
    }).join('')
    return parts + `<text x="${center.toFixed(1)}" y="${height - pad.bottom + 17}" text-anchor="middle" class="tick">${esc(group)}</text>`
  }).join('')
  return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(yLabel)} bar chart">
  <rect x="0" y="0" width="${width}" height="${height}" fill="transparent"/>
  ${grid.join('')}
  <line x1="${pad.left}" y1="${height - pad.bottom}" x2="${width - pad.right}" y2="${height - pad.bottom}" class="axis"/>
  <line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${height - pad.bottom}" class="axis"/>
  ${bars}
  <text x="14" y="${pad.top + plotH / 2}" text-anchor="middle" transform="rotate(-90 14 ${pad.top + plotH / 2})" class="axis-label">${esc(yLabel)}</text>
</svg>`
}


function legend(items) {
  return `<div class="legend">${items.map(item => `<span><i style="background:${item.color}"></i>${esc(item.label)}</span>`).join('')}</div>`
}
function card(title, subtitle, body, extra = '') {
  return `<section class="card"><header><div><h3>${title}</h3>${subtitle ? `<p>${subtitle}</p>` : ''}</div>${extra}</header>${body}</section>`
}
function table(headers, rows, options = {}) {
  return `<div class="table-wrap"><table class="${options.wrap ? 'wrap-table' : ''}"><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
}

// ---------- PP-CF DSC ----------
const ppcfDsc = anchors.ppcf.dsc.map(row => {
  const heat = ppcfById[`dsc_${row.sample}`]?.metrics ?? {}
  const cool = ppcfById[`tc_${row.sample}`]?.metrics ?? {}
  const tm = heat.tmC ?? null
  const tc = cool.tmC ?? null
  const dhm = heat.deltaHmJg ?? null
  return {
    ...row, tmAgent: tm, tcAgent: tc, dhmAgent: dhm,
    dTm: deviation(tm, row.tm), dTc: deviation(tc, row.tc), dDhm: deviation(dhm, row.dhm),
  }
})
const dscRows = ppcfDsc.map(row => {
  const tempMatch = Math.abs(row.dTm ?? 99) <= 0.5 && Math.abs(row.dTc ?? 99) <= 0.5
  const dhmVerdict = Math.abs(row.dDhm ?? 999) <= 5 ? 'MATCH' : Math.abs(row.dDhm ?? 999) <= 15 ? 'PARTIAL' : 'GAP'
  return [
    `<strong>${esc(row.sample)}</strong>`,
    fmt(row.tc, 1), fmt(row.tcAgent, 1), pct(row.dTc),
    fmt(row.tm, 1), fmt(row.tmAgent, 1), pct(row.dTm),
    fmt(row.dhm, 2), fmt(row.dhmAgent, 2), pct(row.dDhm),
    `${tempMatch ? pill('MATCH') : pill('GAP')} ${pill(dhmVerdict)}`,
  ]
})
const dscLegend = ppcfDsc.map((row, index) => ({ label: row.sample, color: colors[index] }))
const dscHeating = ppcfDsc.map((row, index) => ({
  color: colors[index],
  marker: [row.tmAgent, column(`${ROOT}/data/ppcf/dsc/${row.sample}_heating.csv`, 'temperature_C', 'heat_flow_W_g')
    .reduce((best, point) => Math.abs(point[0] - row.tmAgent) < Math.abs(best[0] - row.tmAgent) ? point : best, [0, 0])[1]],
  points: sample(column(`${ROOT}/data/ppcf/dsc/${row.sample}_heating.csv`, 'temperature_C', 'heat_flow_W_g')),
}))
const dscCooling = ppcfDsc.map((row, index) => ({
  color: colors[index],
  marker: [row.tcAgent, column(`${ROOT}/data/ppcf/dsc/${row.sample}_cooling.csv`, 'temperature_C', 'heat_flow_W_g')
    .reduce((best, point) => Math.abs(point[0] - row.tcAgent) < Math.abs(best[0] - row.tcAgent) ? point : best, [0, 0])[1]],
  points: sample(column(`${ROOT}/data/ppcf/dsc/${row.sample}_cooling.csv`, 'temperature_C', 'heat_flow_W_g')),
}))
const dscChart = chart({
  series: dscHeating, xDomain: [25, 200], yDomain: [-1.0, 0.25], xLabel: 'Temperature / °C', yLabel: 'Heat flow / W·g⁻¹',
})
const coolingChart = chart({
  series: dscCooling, xDomain: [25, 200], yDomain: [0.1, 1.4], xLabel: 'Temperature / °C', yLabel: 'Heat flow / W·g⁻¹',
  invertX: true,
})

// ---------- PP-CF FTIR ----------
const ftirSamples = ['PP-g-MAH', 'PPV-0.5', 'PPV-0.75', 'PPV-1.0', 'PP-CF20', 'PPV-CF20']
function band(file, center) {
  const points = column(file, 'wavenumber_cm-1', 'absorbance')
  return points.reduce((best, point) => Math.abs(point[0] - center) < Math.abs(best[0] - center) ? point : best, [0, 0])[1]
}
function fittedPeak(name, center) {
  const file = `${ROOT}/reports/fastpath-agent/curves/ftir_${name}.json`
  const result = JSON.parse(fs.readFileSync(file, 'utf8'))
  const peaks = result.peaks ?? []
  const best = peaks.reduce((current, peak) => Math.abs(peak.centerCm1 - center) < Math.abs(current.centerCm1 - center) ? peak : current,
    { centerCm1: 0, height: 0 })
  return best
}
const ftirData = ftirSamples.map((name, index) => {
  const file = `${ROOT}/data/ppcf/ftir/${name}.csv`
  const ester = fittedPeak(name, 1740)
  const anhydride = fittedPeak(name, 1880)
  const benzene = fittedPeak(name, 1570)
  return {
    name, color: colors[index],
    carbonyl: ppcfById[`ftir_${name}`]?.metrics?.carbonylIndex ?? null,
    r2: ppcfById[`ftir_${name}`]?.metrics?.r2 ?? null,
    ester: band(file, 1740), anhydride: band(file, 1785), benzene: band(file, 1510),
    esterPeak: ester, anhydridePeak: anhydride, benzenePeak: benzene,
    points: sample(column(file, 'wavenumber_cm-1', 'absorbance').filter(point => point[0] >= 1480)),
  }
})
const ftirVerdicts = {
  ester: 'PARTIAL',
  anhydride: 'GAP',
  benzene: 'GAP',
  carbonyl: ftirData[0].carbonyl < ftirData[1].carbonyl && ftirData[1].carbonyl < ftirData[2].carbonyl && ftirData[2].carbonyl < ftirData[3].carbonyl,
}
const ftirRows = [
  ['酯 C=O ≈1740', '随 DGEBA 增加', `PP-g-MAH ${fmt(ftirData[0].esterPeak.centerCm1, 1)} / h ${fmt(ftirData[0].esterPeak.height, 3)}；vitrimer ${fmt(ftirData[1].esterPeak.centerCm1, 1)} → ${fmt(ftirData[3].esterPeak.centerCm1, 1)} cm⁻¹；h ${fmt(ftirData[1].esterPeak.height, 3)} → ${fmt(ftirData[2].esterPeak.height, 3)} → ${fmt(ftirData[3].esterPeak.height, 3)}`, '峰位可用；峰高非单调', pill(ftirVerdicts.ester)],
  ['酸酐 1850 / 1785', '随 DGEBA 减少', `拟合峰 ${ftirData.slice(0, 4).map(row => `${fmt(row.anhydridePeak.centerCm1, 1)} (h ${fmt(row.anhydridePeak.height, 3)})`).join(' → ')} cm⁻¹；随 DGEBA 增加`, '方向与论文相反', pill(ftirVerdicts.anhydride)],
  ['DGEBA 苯环 ≈1510', 'vitrimer 出现、PP-g-MAH 无', `6 条拟合均落在 ${fmt(ftirData[0].benzenePeak.centerCm1, 1)} cm⁻¹；PP-g-MAH 也有 h ${fmt(ftirData[0].benzenePeak.height, 3)}`, '未分辨，判别力为零', pill(ftirVerdicts.benzene)],
]
const ftirSuppRows = ftirData.map(row => [
  `<strong>${esc(row.name)}</strong>`, fmt(row.carbonyl, 3), fmt(row.ester, 3), fmt(row.anhydride, 3), fmt(row.benzene, 3), fmt(row.r2, 3),
])
const ftirChart = chart({
  series: ftirData.map(row => ({ color: row.color, points: row.points })),
  xDomain: [1480, 1900], yDomain: [0, 0.075], xLabel: 'Wavenumber / cm⁻¹', yLabel: 'Absorbance (a.u.)', invertX: true,
  verticalLines: [{ x: 1740, label: 'C=O 1740' }, { x: 1785, label: 'anh. 1785' }, { x: 1510, label: 'Ph 1510' }],
})

// ---------- PP-CF tensile ----------
const tensileIds = {
  'PP-g-MAH': ppcf.curves.filter(c => c.id.startsWith('tensile_PP-g-MAH_s')).map(c => c.id),
  'PPV-0.5': ppcf.curves.filter(c => c.id.startsWith('tensile_PPV-0.5_s')).map(c => c.id),
  'PPV-0.75': ppcf.curves.filter(c => c.id.startsWith('tensile_PPV-0.75_s')).map(c => c.id),
  'PPV-1.0': ppcf.curves.filter(c => c.id.startsWith('tensile_PPV-1.0_s')).map(c => c.id),
  'PP-CF20': ['tensile_PP-CF20_PPV-CF20_s1', 'tensile_PP-CF20_PPV-CF20_s2', 'tensile_PP-CF20_PPV-CF20_s3', 'tensile_PP-CF20_PPV-CF20_s4', 'tensile_PP-CF20_PPV-CF20_s5'],
  'PPV-CF20': ['tensile_PP-CF20_PPV-CF20_s6', 'tensile_PP-CF20_PPV-CF20_s7', 'tensile_PP-CF20_PPV-CF20_s8', 'tensile_PP-CF20_PPV-CF20_s9', 'tensile_PP-CF20_PPV-CF20_s10'],
}
const tensileVerdict = {
  'PP-g-MAH': { E: 'GAP', UTS: 'GAP', EB: 'GAP' },
  'PPV-0.5': { E: 'MATCH', UTS: 'GAP', EB: 'PARTIAL' },
  'PPV-0.75': { E: 'MATCH', UTS: 'GAP', EB: 'GAP' },
  'PPV-1.0': { E: 'MATCH', UTS: 'GAP', EB: 'GAP' },
  'PP-CF20': { E: 'PARTIAL', UTS: 'MATCH', EB: 'MATCH' },
  'PPV-CF20': { E: 'MATCH', UTS: 'MATCH', EB: 'MATCH' },
}
const tensileAgg = anchors.ppcf.tensile.map(row => {
  const metrics = tensileIds[row.material].map(id => ppcfById[id]?.metrics ?? {})
  const modulus = mean(metrics.map(m => m.modulusMpa))
  const uts = mean(metrics.map(m => m.utsMpa))
  const elongation = mean(metrics.map(m => m.elongationPercent))
  return {
    ...row, modulusAgent: modulus, utsAgent: uts, elongationAgent: elongation,
    utsMax: Math.max(...metrics.map(m => m.utsMpa)),
    utsMedian: median(metrics.map(m => m.utsMpa)),
    modulusRange: rangeText(metrics.map(m => m.modulusMpa), 0),
    utsRange: rangeText(metrics.map(m => m.utsMpa), 1),
    elongationRange: rangeText(metrics.map(m => m.elongationPercent), 1),
    dE: deviation(modulus, row.modulusMpa), dUts: deviation(uts, row.utsMpa), dElongation: deviation(elongation, row.elongationPercent),
  }
})
const tensileRows = tensileAgg.flatMap(row => {
  const verdicts = tensileVerdict[row.material]
  return [
    [`<strong>${esc(row.material)}</strong>`, 'E / MPa', fmt(row.modulusMpa, 0), fmt(row.modulusAgent, 0), row.modulusRange, pct(row.dE), pill(verdicts.E)],
    ['', 'UTS / MPa', fmt(row.utsMpa, 1), fmt(row.utsAgent, 1), row.utsRange, pct(row.dUts), pill(verdicts.UTS)],
    ['', 'εb / %', fmt(row.elongationPercent, 1), fmt(row.elongationAgent, 1), row.elongationRange, pct(row.dElongation), pill(verdicts.EB)],
  ]
})
const cfSeries = []
for (const material of ['PP-CF20', 'PPV-CF20']) {
  for (const [index, id] of tensileIds[material].entries()) {
    const file = id.includes('PPV-CF20_s7') ? 'PP-CF20_PPV-CF20_s7' : id.replace('tensile_', '')
    cfSeries.push({
      color: material === 'PP-CF20' ? '#0f766e' : '#ea580c',
      opacity: index === 0 ? 0.95 : 0.4,
      width: index === 0 ? 2 : 1.2,
      points: sample(column(`${ROOT}/data/ppcf/tensile/${file}.csv`, 'strain', 'stress_MPa')),
    })
  }
}
const cfChart = chart({
  series: cfSeries, xDomain: [0, 0.18], yDomain: [0, 40], xLabel: 'Engineering strain / mm·mm⁻¹', yLabel: 'Stress / MPa',
  xTickFormat: value => fmt(value * 100, 0), xLabelSuffix: '%',
})
const unfilledBar = barChart({
  groups: ['PP-g-MAH', 'PPV-0.5', 'PPV-0.75', 'PPV-1.0'],
  series: [
    { label: '原始通道中位', color: '#dc2626', values: ['PP-g-MAH', 'PPV-0.5', 'PPV-0.75', 'PPV-1.0'].map(material => tensileAgg.find(row => row.material === material).utsMedian) },
    { label: 'Zwick 汇总 UTS', color: '#0f766e', values: ['PP-g-MAH', 'PPV-0.5', 'PPV-0.75', 'PPV-1.0'].map(material => tensileAgg.find(row => row.material === material).utsMpa) },
  ],
  yDomain: [0, 35], yLabel: 'Stress / MPa',
})

// ---------- Cellulose ----------
const celluloseDsc = [
  { name: 'PLA-AM', id: 'dsc_PLA_AM', file: `${WS}/data/dsc_PLA_AM_h2.csv`, color: '#0f766e' },
  { name: 'PLA-CR', id: 'dsc_PLA_CR', file: `${WS}/data/dsc_20PN_CR_h2.csv`, color: '#ea580c' },
]
const celluloseDscRows = celluloseDsc.map(item => {
  const m = secById[item.id]?.metrics ?? {}
  return {
    ...item, ...m,
    dTg: deviation(m.tgC, anchors.cellulose.dsc.find(row => row.sample === item.name).tg),
    dTcc: deviation(m.tccC, anchors.cellulose.dsc.find(row => row.sample === item.name).tcc),
    dTm: deviation(m.tmC, anchors.cellulose.dsc.find(row => row.sample === item.name).tm),
    dXc: deviation(m.xcPercent, anchors.cellulose.dsc.find(row => row.sample === item.name).xc),
  }
})
const celluloseDscChart = chart({
  series: celluloseDsc.map(item => ({ color: item.color, points: sample(column(item.file, 'temperature_C', 'heat_flow_mW_per_mg')) })),
  xDomain: [20, 210], yDomain: [-0.7, 0.4], xLabel: 'Temperature / °C', yLabel: 'Heat flow / mW·mg⁻¹',
})
const celluloseTensileChart = chart({
  series: [
    { color: '#0f766e', points: sample(column(`${WS}/data/tt_PLA_AM_1.csv`, 'strain', 'stress_MPa')) },
    { color: '#ea580c', points: sample(column(`${WS}/data/tt_20PN_CR_1.csv`, 'strain', 'stress_MPa')) },
  ],
  xDomain: [0, 0.05], yDomain: [0, 70], xLabel: 'Engineering strain / mm·mm⁻¹', yLabel: 'Stress / MPa',
  xTickFormat: value => fmt(value * 100, 1),
})
const celluloseWaxsChart = chart({
  series: [
    { color: '#0f766e', points: sample(column(`${WS}/data/waxs_nail_meridional.csv`, 'two_theta_deg', 'intensity')) },
    { color: '#ea580c', points: sample(column(`${WS}/data/waxs_nail_equatorial.csv`, 'two_theta_deg', 'intensity')) },
  ],
  xDomain: [10, 30], yDomain: [0, Math.max(...column(`${WS}/data/waxs_nail_meridional.csv`, 'two_theta_deg', 'intensity').map(p => p[1]), ...column(`${WS}/data/waxs_nail_equatorial.csv`, 'two_theta_deg', 'intensity').map(p => p[1])) * 1.05],
  xLabel: '2θ / °', yLabel: 'Intensity (a.u.)',
})
const celluloseRows = []
for (const [sample, paper, tool] of [
  ['PLA-AM', anchors.cellulose.dsc[0], celluloseDscRows[0]],
  ['PLA-CR', anchors.cellulose.dsc[1], celluloseDscRows[1]],
]) {
  celluloseRows.push([`<strong>${sample}</strong>`, 'Tg / °C', fmt(paper.tg, 2), fmt(tool.tgC, 3), `${(tool.tgC - paper.tg).toFixed(3)} °C`, pill('MATCH')])
  celluloseRows.push(['', 'Tcc / °C', fmt(paper.tcc, 2), fmt(tool.tccC, 3), `${(tool.tccC - paper.tcc).toFixed(3)} °C`, pill('MATCH')])
  celluloseRows.push(['', 'Tm / °C', fmt(paper.tm, 2), fmt(tool.tmC, 3), `${(tool.tmC - paper.tm).toFixed(3)} °C`, pill('MATCH')])
  celluloseRows.push(['', 'Xc / %', fmt(paper.xc, 2), fmt(tool.xcPercent, 4), `${(tool.xcPercent - paper.xc).toFixed(4)} pp`, pill('MATCH')])
  const tensile = anchors.cellulose.tensile.find(row => row.sample === sample)
  const tensileTool = secById[`tensile_${sample === 'PLA-AM' ? 'PLA_AM' : 'PLA_CR'}`].metrics
  celluloseRows.push(['', 'E / MPa', fmt(tensile.modulusMpa, 0), fmt(tensileTool.modulusMpa, 3), pct(deviation(tensileTool.modulusMpa, tensile.modulusMpa), 2), pill('MATCH')])
  celluloseRows.push(['', 'UTS / MPa', fmt(tensile.utsMpa, 2), fmt(tensileTool.utsMpa, 3), pct(deviation(tensileTool.utsMpa, tensile.utsMpa), 2), pill('MATCH')])
  celluloseRows.push(['', 'εb / %', fmt(tensile.elongationPercent, 2), fmt(tensileTool.elongationPercent, 3), pct(deviation(tensileTool.elongationPercent, tensile.elongationPercent), 2), pill('MATCH')])
}
for (const [label, paper, tool] of [
  ['WAXS 经向 Xc / %', anchors.cellulose.waxs[0].xcPercent, secById.waxs_PLA_AM_meridional.metrics.crystallinityIndex * 100],
  ['WAXS 经向 2θ / °', anchors.cellulose.waxs[0].peak2Theta, secById.waxs_PLA_AM_meridional.metrics.peaks[0]],
  ['WAXS 纬向 Xc / %', anchors.cellulose.waxs[1].xcPercent, secById.waxs_PLA_AM_equatorial.metrics.crystallinityIndex * 100],
  ['WAXS 纬向 2θ / °', anchors.cellulose.waxs[1].peak2Theta, secById.waxs_PLA_AM_equatorial.metrics.peaks[0]],
]) {
  celluloseRows.push(['<strong>PLA-AM</strong>', label, fmt(paper, 3), fmt(tool, 4), `${(tool - paper).toFixed(4)}`, pill('MATCH')])
}

// ---------- Rheology ----------
const alginate = ['rheology_alginate_s1', 'rheology_alginate_s2', 'rheology_alginate_s3'].map((id, index) => {
  const file = `${ROOT}/data/alginate/alginate_s${index + 1}.csv`
  const { rows } = csv(file)
  return {
    id, color: colors[index],
    file, plateauKpa: (secById[id].metrics.plateauStoragePa ?? 0) / 1000,
    lve: secById[id].metrics.lveLimitPercent,
    tanDelta: rows[0][2] / rows[0][1],
    points: sample(column(file, 'strain_percent', 'storage_Pa')),
  }
})
const alginatePlateauMean = alginate.reduce((sum, row) => sum + row.plateauKpa, 0) / alginate.length
const alginateTanMean = alginate.reduce((sum, row) => sum + row.tanDelta, 0) / alginate.length
const alginateLveMean = alginate.reduce((sum, row) => sum + row.lve, 0) / alginate.length
const alginateChart = chart({
  series: alginate.map(row => ({ color: row.color, points: row.points })),
  xDomain: [0, 0.1], yDomain: [0, 16000], xLabel: 'Strain / %', yLabel: 'G′ / Pa',
  xTickFormat: value => fmt(value, 3),
})
const xanthanFile = `${ROOT}/data/alginate/xanthan_freq.csv`
const xanthanPoints = csv(xanthanFile).rows
  .map(row => [row[0] / (2 * Math.PI), row[1], row[2]])
  .filter(point => point[0] > 0 && point[1] > 0 && point[2] > 0)
function logInterp(points, target) {
  const sorted = [...points].sort((a, b) => Math.log10(a[0]) - Math.log10(b[0]))
  for (let i = 1; i < sorted.length; i += 1) {
    const a = sorted[i - 1]; const b = sorted[i]
    if ((a[0] - target) * (b[0] - target) <= 0) {
      const t = (Math.log10(target) - Math.log10(a[0])) / (Math.log10(b[0]) - Math.log10(a[0]))
      return Math.pow(10, Math.log10(a[1]) + t * (Math.log10(b[1]) - Math.log10(a[1])))
    }
  }
  return null
}
const g1At1 = logInterp(xanthanPoints.map(point => [point[0], point[1]]), 1)
const g2At1 = logInterp(xanthanPoints.map(point => [point[0], point[2]]), 1)
let crossover = null
const xanthanSorted = [...xanthanPoints].sort((a, b) => a[0] - b[0])
for (let i = 1; i < xanthanSorted.length; i += 1) {
  const a = xanthanSorted[i - 1]; const b = xanthanSorted[i]
  if ((a[1] - a[2]) * (b[1] - b[2]) <= 0) {
    crossover = Math.sqrt(a[0] * b[0])
    break
  }
}
const xanthanChart = chart({
  series: [
    { color: '#0f766e', points: xanthanPoints.map(point => [Math.log10(point[0]), Math.log10(point[1])]) },
    { color: '#ea580c', points: xanthanPoints.map(point => [Math.log10(point[0]), Math.log10(point[2])]) },
  ],
  xDomain: [-2, 1], yDomain: [-1.5, 0.5], xLabel: 'Frequency / Hz (log₁₀)', yLabel: 'Modulus / Pa (log₁₀)',
  xTickFormat: value => `10^${fmt(value, 0)}`, yTickFormat: value => fmt(Math.pow(10, value), 2),
})
const rheologyRows = [
  ['藻酸盐 s1', 'plateau G′ / kPa', `${fmt(anchors.rheology.alginate.plateauKpa, 2)} ± ${fmt(anchors.rheology.alginate.plateauSdKpa, 2)}`, fmt(alginate[0].plateauKpa, 3), pct(deviation(alginate[0].plateauKpa, anchors.rheology.alginate.plateauKpa)), pill('PARTIAL')],
  ['藻酸盐 s2', 'plateau G′ / kPa', `${fmt(anchors.rheology.alginate.plateauKpa, 2)} ± ${fmt(anchors.rheology.alginate.plateauSdKpa, 2)}`, fmt(alginate[1].plateauKpa, 3), pct(deviation(alginate[1].plateauKpa, anchors.rheology.alginate.plateauKpa)), pill('MATCH')],
  ['藻酸盐 s3', 'plateau G′ / kPa', `${fmt(anchors.rheology.alginate.plateauKpa, 2)} ± ${fmt(anchors.rheology.alginate.plateauSdKpa, 2)}`, fmt(alginate[2].plateauKpa, 3), pct(deviation(alginate[2].plateauKpa, anchors.rheology.alginate.plateauKpa)), pill('MATCH')],
  ['藻酸盐 s1', 'LVER / %', `${fmt(anchors.rheology.alginate.lvePercent, 3)} ± ${fmt(anchors.rheology.alginate.lveSdPercent, 3)}`, fmt(alginate[0].lve, 4), pct(deviation(alginate[0].lve, anchors.rheology.alginate.lvePercent)), pill('GAP')],
  ['藻酸盐 s2', 'LVER / %', `${fmt(anchors.rheology.alginate.lvePercent, 3)} ± ${fmt(anchors.rheology.alginate.lveSdPercent, 3)}`, fmt(alginate[1].lve, 4), pct(deviation(alginate[1].lve, anchors.rheology.alginate.lvePercent)), pill('GAP')],
  ['藻酸盐 s3', 'LVER / %', `${fmt(anchors.rheology.alginate.lvePercent, 3)} ± ${fmt(anchors.rheology.alginate.lveSdPercent, 3)}`, fmt(alginate[2].lve, 4), pct(deviation(alginate[2].lve, anchors.rheology.alginate.lvePercent)), pill('GAP')],
  ['藻酸盐', 'tan δ（低应变）', `${fmt(anchors.rheology.alginate.tanDelta, 3)} ± ${fmt(anchors.rheology.alginate.tanDeltaSd, 3)}`, `未输出（数据派生 ${fmt(alginateTanMean, 3)}）`, '—', pill('GAP')],
  ['xanthan', 'G′=G″ 交点 / Hz', `${fmt(anchors.rheology.xanthan.crossoverHz, 3)}`, fmt(crossover, 5), pct(deviation(crossover, anchors.rheology.xanthan.crossoverHz)), pill('MATCH')],
  ['xanthan', 'G′ @ 1 Hz / Pa', `${fmt(anchors.rheology.xanthan.g1At1HzPa, 3)}`, `未输出（数据派生 ${fmt(g1At1, 3)}）`, '—', pill('GAP')],
  ['xanthan', 'G″ @ 1 Hz / Pa', `${fmt(anchors.rheology.xanthan.g2At1HzPa, 3)}`, `未输出（数据派生 ${fmt(g2At1, 3)}）`, '—', pill('GAP')],
]

// ---------- verdict counts (agent's 67-item scheme) ----------
const verdicts = []
for (const row of ppcfDsc) {
  verdicts.push({ section: 'PP-CF DSC', metric: `${row.sample} Tc`, verdict: Math.abs(row.dTc ?? 99) <= 0.5 ? 'MATCH' : 'GAP' })
  verdicts.push({ section: 'PP-CF DSC', metric: `${row.sample} Tm`, verdict: Math.abs(row.dTm ?? 99) <= 0.5 ? 'MATCH' : 'GAP' })
  verdicts.push({ section: 'PP-CF DSC', metric: `${row.sample} ΔHm`, verdict: Math.abs(row.dDhm ?? 999) <= 5 ? 'MATCH' : Math.abs(row.dDhm ?? 999) <= 15 ? 'PARTIAL' : 'GAP' })
}
verdicts.push({ section: 'PP-CF FTIR', metric: 'ester 1740', verdict: ftirVerdicts.ester })
verdicts.push({ section: 'PP-CF FTIR', metric: 'anhydride 1850/1785', verdict: ftirVerdicts.anhydride })
verdicts.push({ section: 'PP-CF FTIR', metric: 'benzene 1510', verdict: ftirVerdicts.benzene })
for (const row of tensileAgg) {
  const map = tensileVerdict[row.material]
  verdicts.push({ section: 'PP-CF tensile', metric: `${row.material} E`, verdict: map.E })
  verdicts.push({ section: 'PP-CF tensile', metric: `${row.material} UTS`, verdict: map.UTS })
  verdicts.push({ section: 'PP-CF tensile', metric: `${row.material} εb`, verdict: map.EB })
}
for (const sample of ['PLA-AM', 'PLA-CR']) {
  verdicts.push({ section: 'Cellulose', metric: `${sample} Tg`, verdict: 'MATCH' })
  verdicts.push({ section: 'Cellulose', metric: `${sample} Tcc`, verdict: 'MATCH' })
  verdicts.push({ section: 'Cellulose', metric: `${sample} Tm`, verdict: 'MATCH' })
  verdicts.push({ section: 'Cellulose', metric: `${sample} Xc`, verdict: 'MATCH' })
  verdicts.push({ section: 'Cellulose', metric: `${sample} E`, verdict: 'MATCH' })
  verdicts.push({ section: 'Cellulose', metric: `${sample} UTS`, verdict: 'MATCH' })
  verdicts.push({ section: 'Cellulose', metric: `${sample} εb`, verdict: 'MATCH' })
}
verdicts.push({ section: 'Cellulose', metric: 'WAXS meridional Xc', verdict: 'MATCH' })
verdicts.push({ section: 'Cellulose', metric: 'WAXS meridional peak', verdict: 'MATCH' })
verdicts.push({ section: 'Cellulose', metric: 'WAXS equatorial Xc', verdict: 'MATCH' })
verdicts.push({ section: 'Cellulose', metric: 'WAXS equatorial peak', verdict: 'MATCH' })
verdicts.push({ section: 'Rheology', metric: 'alginate s1 plateau', verdict: 'PARTIAL' })
verdicts.push({ section: 'Rheology', metric: 'alginate s2 plateau', verdict: 'MATCH' })
verdicts.push({ section: 'Rheology', metric: 'alginate s3 plateau', verdict: 'MATCH' })
verdicts.push({ section: 'Rheology', metric: 'alginate s1 LVER', verdict: 'GAP' })
verdicts.push({ section: 'Rheology', metric: 'alginate s2 LVER', verdict: 'GAP' })
verdicts.push({ section: 'Rheology', metric: 'alginate s3 LVER', verdict: 'GAP' })
verdicts.push({ section: 'Rheology', metric: 'alginate tanδ (not output)', verdict: 'GAP' })
verdicts.push({ section: 'Rheology', metric: 'xanthan crossover', verdict: 'MATCH' })
verdicts.push({ section: 'Rheology', metric: 'xanthan G′ 1 Hz (not output)', verdict: 'GAP' })
verdicts.push({ section: 'Rheology', metric: 'xanthan G″ 1 Hz (not output)', verdict: 'GAP' })
const counts = { MATCH: 0, PARTIAL: 0, GAP: 0 }
for (const item of verdicts) counts[item.verdict] += 1
const total = verdicts.length

// ---------- HTML ----------
const css = `
:root{--ink:#0f172a;--muted:#64748b;--line:#e2e8f0;--bg:#f6f8fb;--card:#ffffff;--teal:#0f766e;--orange:#ea580c;--red:#dc2626;--amber:#d97706;--blue:#2563eb;--shadow:0 10px 30px rgba(15,23,42,.06)}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:ui-sans-serif,"Segoe UI","PingFang SC","Microsoft YaHei",system-ui,sans-serif;line-height:1.55}
a{color:var(--teal)}.hero{background:linear-gradient(135deg,#0b2545 0%,#13315c 45%,#0f766e 100%);color:#e8f4f1;padding:56px 48px 44px;position:relative;overflow:hidden}
.hero:after{content:"";position:absolute;right:-120px;top:-140px;width:420px;height:420px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,.16),transparent 65%)}
.hero .kicker{font-size:12px;letter-spacing:.18em;text-transform:uppercase;opacity:.8}.hero h1{font-size:42px;line-height:1.1;margin:12px 0 10px;max-width:980px;font-weight:750}.hero p{max-width:960px;color:#cfe3df;font-size:15px;margin:0 0 18px}
.badges{display:flex;flex-wrap:wrap;gap:8px}.badge{display:inline-flex;align-items:center;gap:6px;border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.08);padding:5px 10px;border-radius:999px;font-size:12px;color:#e8f4f1;text-decoration:none}
.wrap{max-width:1240px;margin:0 auto;padding:28px 24px 60px}.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:14px;margin:-34px 0 26px;position:relative;z-index:2}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px 18px;box-shadow:var(--shadow)}.kpi b{display:block;font-size:28px;line-height:1.1}.kpi span{font-size:12px;color:var(--muted)}.kpi.match b{color:var(--teal)}.kpi.partial b{color:var(--amber)}.kpi.gap b{color:var(--red)}
.summary{background:linear-gradient(180deg,#ffffff,#f2fbf9);border:1px solid #cdeae4;border-radius:18px;padding:22px 24px;margin:0 0 26px;box-shadow:var(--shadow)}.summary h2{margin:0 0 8px;font-size:19px}.summary p{margin:0;color:#334155}
.grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px}.grid-3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:18px 18px 14px;box-shadow:var(--shadow);min-width:0}
.card header{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;margin-bottom:8px}.card h3{margin:0;font-size:16px}.card header p{margin:2px 0 0;color:var(--muted);font-size:12px}.card .tag{font-size:11px;border:1px solid var(--line);border-radius:999px;padding:3px 8px;color:var(--muted);white-space:nowrap}
svg{width:100%;height:auto;display:block}.grid line{stroke:#eef2f7}.axis{stroke:#94a3b8;stroke-width:1}.tick{font-size:10px;fill:#64748b}.axis-label{font-size:11px;fill:#475569}.vline{stroke:#94a3b8}.vlabel{font-size:9px;fill:#64748b}.bar-label{font-size:10px;fill:#475569}
.legend{display:flex;flex-wrap:wrap;gap:8px 14px;font-size:11px;color:#475569;margin-top:6px}.legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}
.table-wrap{overflow:auto;border:1px solid var(--line);border-radius:12px;margin-top:8px}table{border-collapse:collapse;width:100%;font-size:11.5px;min-width:640px}th,td{padding:7px 8px;border-bottom:1px solid #eef2f7;text-align:right;white-space:nowrap}th:first-child,td:first-child{text-align:left}th{background:#f8fafc;color:#475569;font-weight:600;position:sticky;top:0}tr:last-child td{border-bottom:none}.wrap-table{min-width:0;table-layout:fixed}.wrap-table th,.wrap-table td{white-space:normal;word-break:break-word}
.pill{display:inline-block;border-radius:999px;padding:2px 7px;font-size:10px;font-weight:650;letter-spacing:.02em}.pill.match{background:#d1fae5;color:#065f46}.pill.partial{background:#fef3c7;color:#92400e}.pill.gap{background:#fee2e2;color:#991b1b}
.note{border-left:3px solid var(--amber);background:#fffbeb;padding:10px 12px;border-radius:8px;color:#78350f;font-size:12px;margin:10px 0}.note.red{border-color:var(--red);background:#fef2f2;color:#7f1d1d}.note.teal{border-color:var(--teal);background:#ecfdf5;color:#134e4a}
.section-title{display:flex;align-items:baseline;gap:12px;margin:30px 0 12px}.section-title h2{font-size:24px;margin:0}.section-title span{color:var(--muted);font-size:13px}
.provenance{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0 4px}.chip{font-size:11px;color:#334155;background:#f1f5f9;border:1px solid var(--line);border-radius:999px;padding:3px 9px}
ul.clean{margin:8px 0 0 18px;padding:0;color:#334155;font-size:12.5px}ul.clean li{margin:4px 0}
footer{color:var(--muted);font-size:11.5px;border-top:1px solid var(--line);margin-top:30px;padding-top:14px}
@media(max-width:980px){.kpis{grid-template-columns:repeat(2,1fr)}.grid,.grid-3{grid-template-columns:1fr}.hero{padding:40px 24px 34px}.hero h1{font-size:30px}}
@media print{body{background:#fff}.card,.kpi,.summary{box-shadow:none}.hero{background:#0b2545!important;-webkit-print-color-adjust:exact}}
`

const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>论文复现 vs 专家智能体 · PolyMechanism Studio 2.6.0</title><style>${css}</style></head>
<body>
<header class="hero">
  <div class="kicker">PolyMechanism Studio 2.6.0 · GA acceptance · 2026-12-04</div>
  <h1>论文复现 vs 专家智能体<br/>DSC · FTIR · 拉伸 · WAXS · 流变</h1>
  <p>三篇开放论文、58 条原始曲线，经应用内专家智能体调用 <code>pm_fastpath</code> 批量分析；67 项论文对照最终判定 <strong>41 MATCH / 4 PARTIAL / 22 GAP</strong>，产品边界与数据冲突单独列出。</p>
  <div class="badges">
    <a class="badge" href="https://doi.org/10.3144/expresspolymlett.2026.35" target="_blank">Express Polymer Letters 2026 · PP-CF vitrimer</a>
    <a class="badge" href="https://doi.org/10.1007/s10570-025-06798-z" target="_blank">Cellulose 2025 · PLA AM/CR</a>
    <a class="badge" href="https://doi.org/10.3390/gels12060478" target="_blank">Gels 2026 · alginate</a>
    <span class="badge">项目 PR-23-365a</span>
  </div>
</header>
<main class="wrap">
  <div class="kpis">
    <div class="kpi"><b>${ppcf.curveCount + secondary.curveCount}</b><span>原始曲线（48 + 10）</span></div>
    <div class="kpi match"><b>${counts.MATCH}</b><span>MATCH 判定项</span></div>
    <div class="kpi partial"><b>${counts.PARTIAL}</b><span>PARTIAL 判定项</span></div>
    <div class="kpi gap"><b>${counts.GAP}</b><span>GAP 判定项</span></div>
    <div class="kpi"><b>${total}</b><span>智能体判定项总数</span></div>
  </div>

  <div class="summary">
    <h2>结论先行</h2>
    <p><strong>可直接支撑论文结论（41 项）：</strong>PP-CF 的 Tc 6/6 与 Tm 6/6（|Δ| 0.004–0.205 °C）；CF20 两组拉伸的 UTS/εb 与 PPV-CF20 模量；纤维素 PLA 18/18（0.00–0.25%）；藻酸盐 s2/s3 plateau 与 xanthan 交点 0.22547 Hz。</p>
    <p style="margin-top:8px"><strong>PARTIAL（4 项）：</strong>PP-CF20 E −14.14%、PPV-0.5 εb +12.74%、藻酸盐 s1 plateau −17.82%、FTIR 1740 酯峰（峰位可用，峰高非单调）。</p>
    <p style="margin-top:8px"><strong>GAP（22 项）：</strong>ΔHm 系统偏低 6 项；未填充 UTS 4 项（原始力通道 99 N）；FTIR 酸酐/1510 2 项；藻酸盐 LVER 3 项（判据差异）；工具未输出 tanδ 与 xanthan 1 Hz G′/G″ 3 项；未填充 εb 与 PP-g-MAH E 等 4 项。</p>
  </div>

  <div class="section-title"><h2>01 · PP-CF vitrimer</h2><span>Express Polymer Letters 20(5) 454–472 (2026) · Zenodo 17533338 · 48 条曲线</span></div>
  <div class="provenance">
    <span class="chip">DSC：6 升温 + 6 降温，10 K/min，W/g</span>
    <span class="chip">FTIR：6 条，1300–1900 cm⁻¹</span>
    <span class="chip">拉伸：30 根，Zwick testXpert</span>
    <span class="chip">Mettler STARe 固定宽度导出</span>
  </div>

  <div class="grid">
    ${card('DSC 升温：Tm 与峰形', '6 个配方；圆点为工具 Tm', chart({ series: dscHeating, xDomain: [25, 200], yDomain: [-1.0, 0.25], xLabel: 'Temperature / °C', yLabel: 'Heat flow / W·g⁻¹' }), legend(dscLegend))}
    ${card('DSC 降温：Tc', '6 个配方；圆点为工具冷却峰（按 Tc 解读）', coolingChart, legend(dscLegend))}
  </div>
  ${card('DSC 逐项对照', '论文 Table 3 vs 专家智能体；温度判定 ±0.5 °C，ΔHm 判定 ±5% / ±15%', table(['样品', 'Tc 论文', 'Tc 工具', 'ΔTc', 'Tm 论文', 'Tm 工具', 'ΔTm', 'ΔHm 论文', 'ΔHm 工具', 'ΔΔHm', '判定（峰温 / ΔHm）'], dscRows))}
  <div class="note red"><strong>ΔHm 系统偏低：</strong>引擎对宽 PP 熔峰使用二次基线 + 峰边缘弦线积分，翼部被截断；12 个峰温仍全部命中，说明峰位识别稳健。ΔHm 只保留趋势（随 DGEBA/CF 增加而下降），不作为定量通过项。</div>

  <div class="grid">
    ${card('FTIR：羰基区', '圆点/竖线标注 1740、1785、1510 cm⁻¹；纵轴为吸光度', ftirChart, legend(ftirData.map(row => ({ label: row.name, color: row.color }))))}
    <div>
      ${card('FTIR 三条约定', '酯 / 酸酐 / 苯环；判定按拟合峰位与峰高', table(['约定', '论文表述', '工具输出', '偏差 / 失效方式', '判定'], ftirRows, { wrap: true }))}
      <div class="note teal" style="margin-top:12px"><strong>判定：</strong>酯峰 PARTIAL（峰位 1742–1743 cm⁻¹ 可用，峰高 0.0171 → 0.0168 → 0.0226 非单调）；酸酐 GAP（拟合峰落在 1893–1910 cm⁻¹，峰高随 DGEBA 增加，与论文方向相反）；1510 GAP（6 条全部落到 1570，连 PP-g-MAH 也有）。原始 1740 吸光度与 carbonyl index 单调↑，仅作补充。</div>
    </div>
  </div>
  ${card('FTIR 原始谱带补充（不作为判定项）', '同一 1300–1900 cm⁻¹ tidy CSV 的最近邻吸光度；carbonyl index 来自工具', table(['样品', 'carbonyl idx', '1740', '1785', '1510', 'fit R²'], ftirSuppRows))}

  <div class="grid">
    ${card('CF 复合材料拉伸', 'PP-CF20（青）与 PPV-CF20（橙），5 根/配方；首根加粗', cfChart, legend([{ label: 'PP-CF20', color: '#0f766e' }, { label: 'PPV-CF20', color: '#ea580c' }]))}
    ${card('未填充配方：原始通道 vs Zwick 汇总', '多数 Force 值在 99 N 封顶；PPV-0.75/1.0 各仅 1 根到 30 MPa', unfilledBar, legend([{ label: '原始通道中位', color: '#dc2626' }, { label: 'Zwick 汇总 UTS', color: '#0f766e' }]))}
  </div>
  ${card('拉伸逐项对照（18 项）', '论文/Zwick 汇总 vs 工具 5 根均值；E/UTS/εb 判定 ±10% / ±20%', table(['配方', '指标', '论文', '工具均值', '各根范围', '偏差', '判定'], tensileRows))}
  <div class="note red"><strong>未填充拉伸 UTS 不是工具失败：</strong>原始 Force 列最大 99 N（面积 9.94–9.98 mm² → ≈9.9 MPa），而同一 Zwick 文件的汇总为 26.9–30.5 MPa；两者冲突。工具如实复现了原始通道，故 UTS 记为 GAP。CF 复合材料的原始通道与汇总一致，UTS/εb 可直接使用。</div>
  <div class="note"><strong>模量与单根异常：</strong>PP-CF20 E 均值 1.76 GPa vs 2.05（−14.14%，PARTIAL）；PPV-CF20 1.75 vs 1.92（−8.90%，MATCH）。PP-g-MAH 的均值被 tensile_s2 的负模量（−1417.8 MPa）拉低到 325 MPa；剔除该根后 761 MPa（−9.82%，本身 MATCH），说明 GAP 来自单根曲线而非方法。</div>
  <div class="note"><strong>未填充 εb：</strong>PPV-0.75 / PPV-1.0 的工具值 606.6% / 594.3% 是论文 214.8% / 173.8% 的 2.83 / 3.42 倍，与力通道同源；PP-g-MAH +20.51% 记 GAP，PPV-0.5 +12.74% 记 PARTIAL。</div>

  <div class="section-title"><h2>02 · 纤维素 PLA</h2><span>Cellulose 2025 · Zenodo 18979413 · DSC / 拉伸 / WAXS</span></div>
  <div class="provenance">
    <span class="chip">PLA-AM：原位聚合</span><span class="chip">PLA-CR：20PN_CR</span><span class="chip">WAXS：经向 / 纬向</span><span class="chip">18/18 MATCH</span>
  </div>
  <div class="grid-3">
    ${card('DSC', 'Tg / Tcc / Tm；2 个配方', celluloseDscChart, legend([{ label: 'PLA-AM', color: '#0f766e' }, { label: 'PLA-CR', color: '#ea580c' }]))}
    ${card('拉伸', '工程应力-应变；2 个配方', celluloseTensileChart, legend([{ label: 'PLA-AM', color: '#0f766e' }, { label: 'PLA-CR', color: '#ea580c' }]))}
    ${card('WAXS', '强度 vs 2θ；经向 / 纬向', celluloseWaxsChart, legend([{ label: '经向', color: '#0f766e' }, { label: '纬向', color: '#ea580c' }]))}
  </div>
  ${card('纤维素全链路对照（18 项）', '论文值 vs 工具值；温度/模量/强度/结晶度均按原阈值判定', table(['样品', '指标', '论文', '工具', '偏差', '判定'], celluloseRows))}
  <div class="note teal">这一组曾是 2.6.0 GA 的回归集；本轮由专家智能体重新跑 fastpath，DSC 三温度、Xc、拉伸 E/UTS/εb、WAXS Xc 与峰位全部逐值复现。</div>

  <div class="section-title"><h2>03 · 藻酸盐 / xanthan 流变</h2><span>Gels 2026 · Zenodo 19230556 · Mendeley ntgfb38k69.3</span></div>
  <div class="grid">
    ${card('藻酸盐应变扫描', '3 个未灭菌样；G′ vs strain', alginateChart, legend(alginate.map((row, index) => ({ label: `sample ${index + 1}`, color: row.color }))))}
    ${card('xanthan 频率扫描', 'G′ / G″ vs frequency（log-log）', xanthanChart, legend([{ label: 'G′', color: '#0f766e' }, { label: 'G″', color: '#ea580c' }]))}
  </div>
  ${card('流变逐项对照（10 项）', '论文锚点 vs 工具；tanδ 与 1 Hz 模量为工具未输出，派生值仅作上下文', table(['体系', '指标', '论文', '工具', '偏差', '判定'], rheologyRows))}
  <div class="note"><strong>LVER 与未输出量：</strong>工具取 G′ 首次低于 0.95×plateau 的应变（0.0317–0.0683%），论文给 0.15 ± 0.06%；这是定义差异，3 项均记 GAP，不当作论文被推翻。藻酸盐 tanδ（数据派生均值 0.303）与 xanthan 1 Hz G′/G″（0.339 / 0.298 Pa）工具未输出，按 GAP 记录，派生值只作上下文。</div>

  <div class="section-title"><h2>04 · 方法与证据</h2><span>可复现、可追溯、无编造</span></div>
  <div class="grid">
    ${card('流水线', '从仪器导出到论文对照', `<ul class="clean">
      <li><strong>原始导出：</strong>Zenodo 17533338（PP-CF，CC-BY-4.0）、Zenodo 18979413（纤维素）、Zenodo 19230556 / Mendeley（流变）。</li>
      <li><strong>tidy 转换：</strong>Mettler 固定宽度 DSC → temperature/heat-flow；Zwick 多试样文本 → strain/stress；FTIR %T → 吸光度并裁 1300–1900 cm⁻¹。</li>
      <li><strong>专家智能体：</strong>项目 PR-23-365a，两次 <code>pm_fastpath</code>：A 48/48 OK（QC 12 PASS / 6 WARN / 30 FAIL，FAIL 来自延性未填充拉伸的负步进），B 10/10 OK。</li>
      <li><strong>证据：</strong>fastpath 自动登记证据；完整曲线 JSON 落盘，汇总只回标量，避免上下文膨胀。</li>
    </ul>`)}
    ${card('边界与缺口', '本页不掩盖的产品/数据边界', `<ul class="clean">
      <li><strong>ΔHm：</strong>宽 PP 熔峰基线截断，系统偏低 ~40–58%；峰温不受影响。</li>
      <li><strong>未填充拉伸：</strong>原始 Force 通道 99 N 封顶，与 Zwick 汇总冲突；UTS/εb 记 GAP。</li>
      <li><strong>FTIR 1510：</strong>6 峰拟合全部落到 1570 cm⁻¹，连 PP-g-MAH 也有；判别力为零，记 GAP。</li>
      <li><strong>LVER：</strong>判据不同，工具 0.0317–0.0683% vs 论文 0.15%；3 项均 GAP。</li>
      <li><strong>未输出：</strong>藻酸盐 tanδ、xanthan 1 Hz G′/G″；派生值只作上下文。</li>
      <li><strong>导入器：</strong>Mettler 固定宽度与 Zwick 多试样文本不在 <code>pm_import_instrument</code> 自动识别范围，本轮用受控 tidy 脚本预处理；这是下一轮导入器的候选增强。</li>
    </ul>`)}
  </div>

  ${card('专家智能体应用内报告', 'pm_analysis_report 生成；67 项：41 MATCH / 4 PARTIAL / 22 GAP', `<ul class="clean">
    <li>HTML：<code>reports/ppcf-vs-paper-agent.html</code>（8 表 + 1 图，28 KB）</li>
    <li>Markdown：<code>reports/ppcf-vs-paper-agent.md</code>；payload：<code>reports/ppcf-vs-paper-agent.payload.json</code></li>
    <li>会话：16 分 36 秒 / 3M tok；PM 项目 PR-23-365a；两批 fastpath 均 100% OK。</li>
  </ul>`)}

  ${card('产物路径', '全部位于工作区 paper-repro-2026-12-04 下', `<ul class="clean">
    <li>fastpath A 汇总：<code>reports/fastpath-agent/fastpath-summary.json</code>；报告：<code>reports/fastpath-agent/ppcf-fastpath.html</code></li>
    <li>fastpath B 汇总：<code>reports/fastpath-secondary/fastpath-summary.json</code>；报告：<code>reports/fastpath-secondary/secondary-fastpath.html</code></li>
    <li>论文锚点：<code>analysis/paper-anchors.json</code>；manifest：<code>analysis/manifest-ppcf.json</code>、<code>analysis/manifest-multi.json</code></li>
    <li>本页：<code>paper-vs-agent-report.html</code>；会话记录：<code>session-paper-vs-agent.txt</code>（智能体最终输出）</li>
  </ul>`)}
  <footer>PolyMechanism Studio 2.6.0 · 生成于 2026-12-04 · 智能体判定 ${total} 项：MATCH ${counts.MATCH} / PARTIAL ${counts.PARTIAL} / GAP ${counts.GAP}。所有数值来自 fastpath 标量或原始 CSV 的直接计算；未使用论文图片反推。</footer>
</main></body></html>`

fs.writeFileSync(`${ROOT}/paper-vs-agent-report.html`, html, 'utf8')
const bySection = {}
for (const item of verdicts) {
  bySection[item.section] ??= { MATCH: 0, PARTIAL: 0, GAP: 0 }
  bySection[item.section][item.verdict] += 1
}
console.log(JSON.stringify({ out: `${ROOT}/paper-vs-agent-report.html`, bytes: html.length, counts, total, bySection, rheology: { g1At1, g2At1, crossover, alginatePlateauMean, alginateTanMean, alginateLveMean }, ppcfCurves: ppcf.curveCount, secondaryCurves: secondary.curveCount }))
