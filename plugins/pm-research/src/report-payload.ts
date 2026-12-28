/** Report payload contract for `pm_analysis_report`.
 *
 * The Python renderer needs a specific object shape; before 2.6 the tool
 * description only sketched it in prose and the in-app agent spent ten-plus
 * steps guessing keys such as `headers`. The schema and the minimal example
 * below are part of the tool description, and a failed validation returns
 * them verbatim so the next attempt can be correct on the first try.
 */

export const REPORT_PAYLOAD_SCHEMA = {
  type: 'object',
  required: ['title', 'sections'],
  properties: {
    title: { type: 'string', description: '报告标题（必填）' },
    subtitle: { type: 'string' },
    date: { type: 'string', description: 'YYYY-MM-DD，缺省为当天' },
    kpis: {
      type: 'array',
      items: {
        type: 'object',
        required: ['label'],
        properties: {
          label: { type: 'string' },
          value: { type: ['string', 'number'] },
          unit: { type: 'string' },
          note: { type: 'string' },
        },
      },
    },
    sections: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['heading'],
        properties: {
          heading: { type: 'string' },
          narrative: { type: 'string' },
          table: {
            type: 'object',
            required: ['headers', 'rows'],
            properties: {
              headers: { type: 'array', items: { type: 'string' } },
              rows: { type: 'array', items: { type: 'array', items: { type: ['string', 'number', 'null'] } } },
            },
          },
          figure: {
            type: 'object',
            required: ['series'],
            properties: {
              title: { type: 'string' },
              xLabel: { type: 'string' },
              yLabel: { type: 'string' },
              height: { type: 'number' },
              series: {
                type: 'array',
                minItems: 1,
                items: {
                  type: 'object',
                  required: ['name', 'points'],
                  properties: {
                    name: { type: 'string' },
                    points: { type: 'array', minItems: 2, items: { type: 'array', minItems: 2 } },
                    dash: { type: 'boolean' },
                  },
                },
              },
            },
          },
        },
      },
    },
    conclusions: { type: 'array', items: { type: 'string' } },
    nextSteps: { type: 'array', items: { type: 'string' } },
    verdict: { type: 'string', description: '结论判定（如 PASS / PARTIAL / FAIL / INCOMPLETE）：Markdown 以末行 `VERDICT: <判定>` 收尾，HTML 显示结论判定卡片；缺失会被 lint 提醒' },
    artifacts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'path'],
        properties: { name: { type: 'string' }, path: { type: 'string' } },
      },
    },
  },
} as const

/** Smallest payload that renders both Markdown and a charted HTML page. */
export const REPORT_PAYLOAD_EXAMPLE = {
  title: 'DSC 分析报告',
  subtitle: 'PLA 加热-2 扫描',
  kpis: [{ label: 'Tg', value: 59.1, unit: '°C' }, { label: 'Xc', value: 27.3, unit: '%' }],
  sections: [{
    heading: '热转变',
    narrative: '台阶中点 59.1 °C，冷结晶峰 96.9 °C，熔融峰 175.3 °C。',
    table: { headers: ['量', '值'], rows: [['Tg', 59.1], ['Tm', 175.3]] },
    figure: {
      title: '热流曲线',
      xLabel: '温度 (°C)',
      yLabel: '热流 (mW)',
      series: [{ name: '加热-2', points: [[30, -0.1], [60, 0.2], [96, -0.4], [175, 0.9]] }],
    },
  }],
  conclusions: ['冷结晶焓已从熔融焓中扣除。'],
  nextSteps: ['补充退火样对照。'],
  verdict: 'PASS',
  artifacts: [{ name: '原始数据', path: 'data/dsc.csv' }],
} as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** Return human-readable problems; an empty list means the payload is usable. */
export function validateReportPayload(payload: unknown): string[] {
  if (!isRecord(payload)) return ['payload 必须是对象（不是数组或标量）']
  const problems: string[] = []
  if (!isText(payload.title)) problems.push('title 必填（非空字符串）')

  if (payload.kpis !== undefined) {
    if (!Array.isArray(payload.kpis)) problems.push('kpis 必须是数组')
    else {
      payload.kpis.forEach((kpi, index) => {
        if (!isRecord(kpi)) problems.push(`kpis[${index}] 必须是对象`)
        else if (!isText(kpi.label)) problems.push(`kpis[${index}].label 必填`)
      })
    }
  }

  const sections = payload.sections
  if (!Array.isArray(sections) || sections.length === 0) {
    problems.push('sections 必填且至少 1 节')
    return problems
  }
  sections.forEach((section, index) => {
    if (!isRecord(section)) {
      problems.push(`sections[${index}] 必须是对象`)
      return
    }
    if (!isText(section.heading)) problems.push(`sections[${index}].heading 必填`)
    if (section.narrative !== undefined && typeof section.narrative !== 'string') {
      problems.push(`sections[${index}].narrative 必须是字符串`)
    }
    const table = section.table
    if (table !== undefined) {
      if (!isRecord(table)) problems.push(`sections[${index}].table 必须是对象`)
      else {
        const headers = table.headers
        const rows = table.rows
        if (!Array.isArray(headers) || headers.length === 0) {
          problems.push(`sections[${index}].table.headers 必须是非空数组`)
        } else if (!Array.isArray(rows)) {
          problems.push(`sections[${index}].table.rows 必须是数组`)
        } else {
          rows.forEach((row, rowIndex) => {
            if (!Array.isArray(row)) {
              problems.push(`sections[${index}].table.rows[${rowIndex}] 必须是数组`)
            } else if (row.length !== headers.length) {
              problems.push(
                `sections[${index}].table.rows[${rowIndex}] 有 ${row.length} 列，`
                + `headers 有 ${headers.length} 列`,
              )
            }
          })
        }
      }
    }
    const figure = section.figure
    if (figure !== undefined) {
      if (!isRecord(figure)) {
        problems.push(`sections[${index}].figure 必须是对象`)
        return
      }
      if (!Array.isArray(figure.series) || figure.series.length === 0) {
        problems.push(`sections[${index}].figure.series 必须是非空数组`)
        return
      }
      figure.series.forEach((series, seriesIndex) => {
        const path = `sections[${index}].figure.series[${seriesIndex}]`
        if (!isRecord(series)) {
          problems.push(`${path} 必须是对象`)
          return
        }
        if (!isText(series.name)) problems.push(`${path}.name 必填`)
        const points = series.points
        if (!Array.isArray(points) || points.length < 2) {
          problems.push(`${path}.points 必须是 [[x,y], …] 且至少 2 点`)
          return
        }
        points.forEach((point, pointIndex) => {
          if (!Array.isArray(point) || point.length < 2
            || !isFiniteNumber(point[0]) || !isFiniteNumber(point[1])) {
            problems.push(`${path}.points[${pointIndex}] 必须是 [x, y] 两个有限数字`)
          }
        })
      })
    }
  })

  for (const key of ['conclusions', 'nextSteps'] as const) {
    if (payload[key] !== undefined && (!Array.isArray(payload[key]))) {
      problems.push(`${key} 必须是字符串数组`)
    }
  }
  if (payload.verdict !== undefined && !isText(payload.verdict)) {
    problems.push('verdict 必须是非空字符串（如 PASS / PARTIAL / FAIL / INCOMPLETE）')
  }
  if (payload.artifacts !== undefined) {
    if (!Array.isArray(payload.artifacts)) problems.push('artifacts 必须是数组')
    else {
      payload.artifacts.forEach((artifact, index) => {
        if (!isRecord(artifact) || !isText(artifact.name) || !isText(artifact.path)) {
          problems.push(`artifacts[${index}] 必须是 {name, path}`)
        }
      })
    }
  }
  return problems
}
