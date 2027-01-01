import { z } from 'zod'
import { monday, localDate, yearOf } from './dates'

export const statuses = {
  draft: '下書き',
  not_started: '未着手',
  in_progress: '取り組み中',
  achieved: '達成',
  paused: '休止',
  archived: 'アーカイブ',
}
export const measures = { count: '回数', minutes: '分数', quantity: '任意数値', check: 'チェック' }
export const states = { active: '有効', paused: '休止', ended: '終了' }
export const items = {
  self_acceptance: ['自己肯定', '失敗しても人格を否定せず、原因や改善点を考えられる'],
  composure: ['落ち着き', '話しかけられた時、焦りすぎず自然に応じられる'],
  accept_strengths: ['長所の受容', '褒められた時に否定せず、素直に受け取れる'],
  self_expression: ['自己表現', '他人の評価を気にしすぎず、自分の意見を伝えられる'],
  resilience: ['回復力', '失敗しても反省から次の行動へ移れる'],
}
export const keys = Object.keys(items) as (keyof typeof items)[]
export const blockers = ['忙しかった', '忘れた', '体調・休養', '計画が重い', '効果を感じない', 'その他']
export const proposals = ['維持', '減らす', '増やす', '別の行動に変える', '休止・終了']
export const assessments = ['未評価', '達成', '成長', '挑戦', '未着手']
const s = z.string(),
  required = s.trim().min(1),
  id = z.uuid(),
  date = z.iso.date(),
  time = z.iso.datetime(),
  year = z.int().min(1000).max(9999)
const month = s.regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/)
const zone = s.refine((v) => {
  try {
    localDate(v)
    return true
  } catch {
    return false
  }
})
const week = date.refine((v) => monday(v) === v)
const base = { id, createdAt: time, updatedAt: time }
const scores = z.record(z.enum(keys), z.int().min(1).max(5).nullable())
const snapshot = { goalId: id, goalTitle: required, criteria: s.array() }
const action = {
  goalId: id,
  title: required,
  reason: required,
  type: z.enum(['count', 'minutes', 'quantity', 'check']),
  unit: required,
  target: z.number().positive(),
}
const origin = z.enum(['excel', 'conversation', 'assistant_proposal']).nullable().optional()
const hash = s.regex(/^[a-f0-9]{64}$/)
const scalar = z.union([s, z.number(), z.null()])
const bag = z.record(s, scalar)
const proposalPayload = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('confidence_target'), year, scores }),
  z.strictObject({
    kind: z.literal('quota_draft'),
    goalId: id,
    title: required,
    reason: s,
    type: z.enum(['count', 'minutes', 'check']),
    target: z.int().positive().nullable(),
    unit: s,
  }),
])
export const schema = z.strictObject({
  schemaVersion: z.literal(3),
  settings: z.strictObject({
    ...base,
    locale: z.literal('ja-JP'),
    timezone: zone,
    pending: z.strictObject({ timezone: zone, from: week }).nullable(),
    baseYear: year.max(9989),
    age: z.int().min(0).max(150).nullable(),
  }),
  categories: z
    .strictObject({ ...base, name: required, archivedAt: time.nullable() })
    .array()
    .min(1),
  themes: z.strictObject({ ...base, year, theme: required, statement: required }).array(),
  goalLinks: z.strictObject({ ...base, goalId: id, milestoneId: id }).array(),
  proposals: z
    .strictObject({
      ...base,
      bundleId: required,
      externalKey: required,
      status: z.enum(['pending', 'accepted', 'dismissed']),
      payload: proposalPayload,
    })
    .array(),
  bindings: z
    .strictObject({
      ...base,
      bundleId: required,
      entity: z.enum([
        'settings',
        'categories',
        'themes',
        'visions',
        'milestones',
        'goals',
        'criteria',
        'goalLinks',
        'confidence',
        'proposals',
      ]),
      externalKey: required,
      localId: id,
      revision: z.int().positive(),
      sourceHash: hash,
      source: bag,
      refs: bag,
    })
    .array(),
  planImports: z
    .strictObject({
      ...base,
      bundleId: required,
      revision: z.int().positive(),
      hash,
      year,
      accepted: s.array(),
      pending: s.array(),
      resolutions: s.array(),
    })
    .array(),
  visions: z
    .strictObject({
      ...base,
      categoryId: id,
      title: required,
      targetYear: year.optional(),
      idealSource: origin,
      current: s,
      ideal: s,
      reason: s,
      success: s,
      archivedAt: time.nullable(),
    })
    .array(),
  milestones: z
    .strictObject({
      ...base,
      visionId: id,
      year,
      description: s,
      control: z.enum(['結果・希望', '状態・能力', '自分の行動']).nullable().optional(),
    })
    .array(),
  goals: z
    .strictObject({
      ...base,
      categoryId: id,
      visionId: id.nullable(),
      milestoneId: id.nullable(),
      title: required,
      year,
      reason: s,
      status: z.enum(['draft', 'not_started', 'in_progress', 'achieved', 'paused', 'archived']),
      reasonSource: origin,
      priority: s,
      due: date.nullable(),
      notes: s,
    })
    .array(),
  criteria: z
    .strictObject({
      ...base,
      goalId: id,
      title: required,
      source: origin,
      confidenceItem: z.enum(keys).nullable().optional(),
      control: z.enum(['結果・希望', '状態・能力', '自分の行動']),
      type: z.enum(['定性', '数値', '二値']),
      value: z.number().nullable(),
      unit: s,
      comparison: z.enum(['以上', '以下', '等しい']),
      description: s,
      archivedAt: time.nullable(),
    })
    .array(),
  evidence: z
    .strictObject({
      ...base,
      criterionId: id,
      date,
      value: z.number().nullable(),
      result: z.enum(['未確認', '実現', '未実現']),
      note: s,
      url: z.union([z.literal(''), z.url({ protocol: /^https?$/ })]),
    })
    .array(),
  quotas: z.strictObject({ ...base }).array(),
  versions: z
    .strictObject({
      ...base,
      ...action,
      quotaId: id,
      from: week,
      through: week.nullable(),
      state: z.enum(['active', 'paused', 'ended']),
    })
    .array(),
  plans: z
    .strictObject({
      ...base,
      ...action,
      quotaId: id,
      versionId: id,
      week,
      timezone: zone,
      goalTitle: required,
      categoryName: required,
      excludedAt: time.nullable(),
      excludedReason: s,
    })
    .array(),
  logs: z
    .strictObject({
      ...base,
      planId: id,
      performedOn: date,
      recordedAt: time,
      amount: z.number().positive(),
      note: s,
      cancelledAt: time.nullable(),
    })
    .array(),
  weekly: z
    .strictObject({
      ...base,
      week,
      good: s,
      blockers: z.enum(blockers).array(),
      blockerNote: s,
      improvements: s,
      proposals: z.enum(proposals).array(),
    })
    .array(),
  monthly: z
    .strictObject({
      ...base,
      month,
      notes: s,
      entries: z
        .strictObject({
          categoryId: id,
          change: s,
          evidence: s,
          status: z.enum(['', '継続', '改善', '不明']),
          next: s,
        })
        .array(),
    })
    .array(),
  confidence: z
    .strictObject({
      ...base,
      kind: z.enum(['baseline', 'monthly']),
      period: z.union([month, date]),
      scores,
      note: s.optional(),
      reasons: z.record(z.enum(keys), s),
    })
    .array(),
  targets: z.strictObject({ ...base, year, scores }).array(),
  quarterly: z
    .strictObject({
      ...base,
      year,
      quarter: z.int().min(1).max(4),
      notes: s,
      entries: z.strictObject({ ...snapshot, impact: s, changes: s }).array(),
    })
    .array(),
  imports: z
    .strictObject({
      ...base,
      filename: required,
      hash: s.regex(/^[a-f0-9]{64}$/),
      baseYear: year,
      format: z.literal('timeline-v1'),
      warnings: s.array(),
      rows: z
        .strictObject({
          row: z.int().positive(),
          category: s,
          hint: s,
          visionId: id,
          draftId: id.nullable(),
          cells: s.array(),
        })
        .array(),
    })
    .array(),
  annual: z
    .strictObject({
      ...base,
      year,
      notes: s,
      entries: z
        .strictObject({
          ...snapshot,
          assessment: z.enum(assessments),
          result: s,
          actions: s,
          learning: s,
          wishes: s,
        })
        .array(),
    })
    .array(),
})
export type DB = z.infer<typeof schema>
export type Goal = DB['goals'][number]
export type Criterion = DB['criteria'][number]
export type Version = DB['versions'][number]
export type Plan = DB['plans'][number]
export type Log = DB['logs'][number]
export type Scores = DB['targets'][number]['scores']
export function stamp(old?: { id: string; createdAt: string }) {
  const now = new Date().toISOString()
  return { id: old?.id ?? crypto.randomUUID(), createdAt: old?.createdAt ?? now, updatedAt: now }
}
export function fresh(): DB {
  return {
    schemaVersion: 3,
    settings: {
      ...stamp(),
      locale: 'ja-JP',
      timezone: 'Asia/Tokyo',
      pending: null,
      baseYear: yearOf(localDate('Asia/Tokyo')),
      age: null,
    },
    categories: [
      '仕事',
      '日常・暮らし',
      '趣味・創作',
      '健康・身体',
      'お金・経済',
      '人間関係',
      '学習・成長',
      '精神・価値観',
    ].map((name) => ({ ...stamp(), name, archivedAt: null })),
    themes: [],
    goalLinks: [],
    proposals: [],
    bindings: [],
    planImports: [],
    visions: [],
    milestones: [],
    goals: [],
    criteria: [],
    evidence: [],
    quotas: [],
    versions: [],
    plans: [],
    logs: [],
    weekly: [],
    monthly: [],
    confidence: [],
    targets: [],
    quarterly: [],
    annual: [],
    imports: [],
  }
}
export function put<T extends { id: string }>(rows: T[], value: T) {
  const i = rows.findIndex((r) => r.id === value.id)
  if (i < 0) rows.push(value)
  else rows[i] = value
}
export function ensure(valid: unknown, message: string): asserts valid {
  if (!valid) throw Error(message)
}
export function byId<T extends { id: string }>(rows: T[], id: string) {
  const item = rows.find((r) => r.id === id)
  ensure(item, '参照先が見つかりません。')
  return item
}
