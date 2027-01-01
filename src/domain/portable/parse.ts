import { categoryName } from './matching'
import check from './compiled.cjs'
import { ensure, keys, Scores } from '../model'

export type Source = 'conversation' | 'excel' | 'assistant_proposal'
type Control = 'outcome' | 'state' | 'action'
type Keyed = { key: string }
type Criterion = Keyed & {
  title: string
  controllability: Control
  measurementType: 'qualitative' | 'binary' | 'quantitative'
  source: Source
  confidenceItem: keyof Scores | null
  targetValue?: number
  unit?: string
  comparison?: 'gte' | 'lte' | 'eq'
}
export type Bundle = {
  format: 'life-map-import'
  schemaVersion: 1
  bundleId: string
  revision: number
  settings: {
    baseYear: number
    targetYear: number
    baseAgeAtJan1: number | null
    locale: 'ja-JP'
    timezone: 'Asia/Tokyo'
  }
  annualThemes: { year: number; theme: string; statement: string }[]
  categories: (Keyed & { name: string; sortOrder: number })[]
  visions: (Keyed & {
    categoryKey: string
    title: string
    currentState: string | null
    idealState: string | null
    reason: string | null
    successDescription: string | null
    idealSource: Source | null
    excelRow: number | null
    excelCategory: string | null
    targetYear: number
  })[]
  milestones: (Keyed & {
    visionKey: string
    year: number
    description: string
    excelCell: string | null
    controllability: Control
  })[]
  annualGoals: (Keyed & {
    categoryKey: string
    visionKey: string | null
    year: number
    title: string
    reason: string | null
    reasonSource: Source | null
    status: 'draft'
    notes: string | null
    criteria: Criterion[]
    relatedMilestoneKeys: string[]
  })[]
  confidenceAssessments: (Keyed & {
    kind: 'baseline' | 'monthly'
    dateOrMonth: string
    scores: Scores
    evidenceByItem: Record<keyof Scores, string | null>
    note: string | null
  })[]
  confidenceTargets: { year: number; scores: Scores; requiresConfirmation: true }[]
  quotaDrafts: (Keyed & {
    annualGoalKey: string
    title: string
    reason: string | null
    measurementType: 'count' | 'duration' | 'check'
    target: number | null
    unit: string | null
    requiresConfirmation: true
  })[]
}
export type Input = { bundle: Bundle; hash: string; warnings: string[] }
export const limit = 5 * 1024 * 1024
export const control = { outcome: '結果・希望', state: '状態・能力', action: '自分の行動' } as const
export const sourceLabel = {
  conversation: '本人との対話',
  excel: 'Excel',
  assistant_proposal: 'AI提案',
} as const
export const measurement = { qualitative: '定性', binary: '二値', quantitative: '数値' } as const
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
}
export async function sha(value: unknown) {
  const bytes = new TextEncoder().encode(canonical(value))
  const sum = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(sum), (b) => b.toString(16).padStart(2, '0')).join('')
}
function assertAt(ok: unknown, path: string, reason: string): asserts ok {
  ensure(ok, (path || '/') + '　' + reason)
}
// Check the token stream before JSON.parse can collapse duplicate properties.
function strictJSON(text: string): unknown {
  const token = /\s*("(?:[^"\\]|\\.)*"|[{}\[\],:]|[^\s{}\[\],:"]+)/gy
  let cursor = 0
  let blank: string | undefined
  function next(path: string) {
    token.lastIndex = cursor
    const m = token.exec(text)
    assertAt(m, path, 'JSONの構文を確認してください。')
    cursor = token.lastIndex
    return m[1]
  }
  function string(t: string, path: string) {
    let v: string
    try {
      v = JSON.parse(t)
    } catch {
      throw Error((path || '/') + '　文字列が不正です。')
    }
    if (!v.trim()) blank ??= path
    assertAt(
      [...v].length <= 10000 && !/[\uD800-\uDFFF]/u.test(v),
      path,
      '空白のみの文字列や不正な文字、1万文字を超える値は使用できません。',
    )
    return v
  }
  function read(path: string, t: string, depth: number) {
    if (t.startsWith('"')) {
      string(t, path)
      return
    }
    if (t !== '{' && t !== '[') {
      if (!['true', 'false', 'null'].includes(t))
        assertAt(
          Number.isFinite(+t) && Math.abs(+t) <= Number.MAX_SAFE_INTEGER,
          path,
          '数値が不正または大きすぎます。',
        )
      return
    }
    assertAt(depth <= 32, path, '入れ子が32階層を超えています。')
    const end = t === '{' ? '}' : ']',
      names = new Set<string>()
    let child = next(path),
      i = 0
    if (child === end) return
    while (true) {
      let k = String(i++)
      if (t === '{') {
        assertAt(child.startsWith('"'), path, 'キーの形式が不正です。')
        k = string(child, path).replaceAll('~', '~0').replaceAll('/', '~1')
        assertAt(!names.has(k), path + '/' + k, 'JSONキーが重複しています。')
        names.add(k)
        assertAt(next(path) === ':', path, 'キーの後の区切りが不正です。')
        child = next(path)
      }
      read(path + '/' + k, child, depth + 1)
      const sep = next(path)
      if (sep === end) return
      assertAt(sep === ',', path, '区切りが不正です。')
      child = next(path)
    }
  }
  read('', next(''), 1)
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw Error('/　JSONの構文を確認してください。')
  }
  if (parsed?.format === 'life-map-import' && blank !== undefined)
    assertAt(false, blank, '空欄には null を指定してください。')
  return parsed
}
export function business(b: Bundle) {
  const { baseYear, targetYear } = b.settings,
    warnings: string[] = []
  assertAt(targetYear === baseYear + 10, '/settings/targetYear', '基準年の10年後を指定してください。')
  const seen = new Set<string>()
  const unique = (group: string, key: string | number, path: string) => {
    const id = group + ':' + key
    assertAt(!seen.has(id), path, '同じキーまたは期間が重複しています。')
    seen.add(id)
  }
  for (const group of [
    'categories',
    'visions',
    'milestones',
    'annualGoals',
    'quotaDrafts',
    'confidenceAssessments',
  ] as const)
    b[group].forEach((item, i) => unique(group, item.key, '/' + group + '/' + i + '/key'))
  const cats = new Set(b.categories.map((c) => c.key))
  const visions = new Map(b.visions.map((v) => [v.key, v]))
  const milestones = new Map(b.milestones.map((m) => [m.key, m]))
  const goals = new Set(b.annualGoals.map((g) => g.key))
  b.categories.forEach((c, i) => unique('name', categoryName(c.name), '/categories/' + i + '/name'))
  b.annualThemes.forEach((t, i) => unique('theme', t.year, '/annualThemes/' + i + '/year'))
  b.visions.forEach((v, i) => {
    const p = '/visions/' + i
    assertAt(cats.has(v.categoryKey), p + '/categoryKey', '分野が存在しません。')
    assertAt(v.targetYear === targetYear, p + '/targetYear', '対象年が一致しません。')
    assertAt(
      !!v.idealState === !!v.idealSource,
      p + '/idealSource',
      '理想像と出典の有無を揃えてください。',
    )
  })
  b.milestones.forEach((m, i) => {
    const p = '/milestones/' + i
    assertAt(visions.has(m.visionKey), p + '/visionKey', '理想像が存在しません。')
    assertAt(m.year >= baseYear && m.year < targetYear, p + '/year', '節目は基準年から10年分です。')
    unique('milestone', m.visionKey + ':' + m.year, p + '/year')
  })
  b.annualGoals.forEach((g, i) => {
    const p = '/annualGoals/' + i
    assertAt(cats.has(g.categoryKey), p + '/categoryKey', '分野が存在しません。')
    assertAt(
      !g.visionKey || visions.get(g.visionKey)?.categoryKey === g.categoryKey,
      p + '/visionKey',
      '同じ分野の理想像を指定してください。',
    )
    assertAt(!!g.reason === !!g.reasonSource, p + '/reasonSource', '理由と出典の有無を揃えてください。')
    g.relatedMilestoneKeys.forEach((key, j) => {
      const m = milestones.get(key),
        pointer = p + '/relatedMilestoneKeys/' + j
      assertAt(
        m &&
          m.year === g.year &&
          visions.get(m.visionKey)?.categoryKey === g.categoryKey &&
          (!g.visionKey || g.visionKey === m.visionKey),
        pointer,
        '同年度・同じ所属の節目を指定してください。',
      )
      unique('links:' + g.key, key, pointer)
    })
    g.criteria.forEach((c, j) => unique('criteria', c.key, p + '/criteria/' + j + '/key'))
  })
  b.confidenceAssessments.forEach((a, i) => {
    const p = '/confidenceAssessments/' + i
    unique(a.kind, a.dateOrMonth, p + '/dateOrMonth')
    assertAt(+a.dateOrMonth.slice(0, 4) > 0, p + '/dateOrMonth', '有効な年月を指定してください。')
    if (!keys.some((k) => a.scores[k] !== null)) warnings.push(p + ' はすべて未評価なので保存しません。')
  })
  b.confidenceTargets.forEach((t, i) => unique('target', t.year, '/confidenceTargets/' + i + '/year'))
  b.quotaDrafts.forEach((q, i) => {
    assertAt(
      goals.has(q.annualGoalKey),
      '/quotaDrafts/' + i + '/annualGoalKey',
      '年間目標が存在しません。',
    )
    assertAt(
      q.target === null ||
        (Number.isInteger(q.target) && (q.measurementType !== 'check' || q.target === 1)),
      '/quotaDrafts/' + i + '/target',
      '正の整数か未設定を指定してください。チェックは1です。',
    )
  })
  return warnings
}
export async function parsePlan(bytes: Uint8Array): Promise<Input> {
  ensure(bytes.length <= limit, '人生計画JSONは5MB以下にしてください。')
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw Error('UTF-8形式で保存してください。')
  }
  const value = strictJSON(text)
  assertAt(
    value && typeof value === 'object' && 'format' in value && value.format === 'life-map-import',
    '/format',
    '人生計画JSONを選択してください。完全バックアップは「JSONから復元」で開きます。',
  )
  if (!check(value)) {
    const e = check.errors![0]
    const prop = e.params.additionalProperty ?? e.params.missingProperty
    const path =
      e.instancePath + (prop ? '/' + String(prop).replaceAll('~', '~0').replaceAll('/', '~1') : '')
    throw Error(
      (path || '/') +
        '　' +
        ({
          additionalProperties: '未対応の項目です。',
          required: '必須項目です。',
          format: '実在する日付を指定してください。',
          const: '指定された形式・版に対応していません。',
        }[e.keyword] ?? '型・値・件数を確認してください。'),
    )
  }
  return { bundle: value, hash: await sha(value), warnings: business(value) }
}
