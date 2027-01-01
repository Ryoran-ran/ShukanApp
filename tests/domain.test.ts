import { it, expect } from 'vitest'
import { localDate, monday, add, age } from '../src/domain/dates'
import { fresh, stamp, keys, Goal, Version, Scores } from '../src/domain/model'
import {
  actual,
  cancel,
  copyGoal,
  forMonth,
  logAction,
  revise,
  saveGoal,
  stats,
  status,
  summary,
  sync,
  validAmount,
  activeCriteria,
} from '../src/domain/rules'
import { restore, validate, csv } from '../src/domain/backup'
const week = '2026-12-28',
  next = add(week, 7),
  sun = add(week, 6)
function fixture() {
  const d = fresh()
  const g: Goal = {
    ...stamp(),
    year: 2027,
    categoryId: d.categories[0].id,
    visionId: null,
    milestoneId: null,
    title: '読書',
    reason: '知識',
    priority: '',
    status: 'not_started',
    notes: '',
    due: null,
  }
  saveGoal(d, g, [
    {
      ...stamp(),
      goalId: g.id,
      title: '本を読む',
      type: '定性',
      description: '',
      value: null,
      comparison: '以上',
      unit: '',
      control: '自分の行動',
      archivedAt: null,
    },
  ])
  const v: Version = {
    ...stamp(),
    quotaId: crypto.randomUUID(),
    goalId: g.id,
    from: week,
    through: null,
    state: 'active',
    type: 'count',
    target: 2,
    title: '音読',
    unit: '回',
    reason: '理解',
  }
  revise(d, v, week)
  sync(d, week, next)
  const p = d.plans[0]
  function record(performedOn = week, amount = 1, id = crypto.randomUUID()) {
    logAction(d, { id, planId: p.id, performedOn, amount, note: '' }, sun)
    return id
  }
  return { d, g, v, p, record }
}
it('AC01/06 年初と週境界', () => {
  expect(fresh().categories).toHaveLength(8)
  expect(age(2027, 25, 2037)).toBe('35歳')
  expect(monday('2027-01-01')).toBe(week)
  expect(monday(localDate('Asia/Tokyo', new Date('2027-01-03T14:59:59Z')))).toBe(week)
  expect(monday(localDate('Asia/Tokyo', new Date('2027-01-03T15:00:00Z')))).toBe(next)
})
it('AC03/04/05/16/21 実行日・取消・重複送信', () => {
  const { d, p, record } = fixture()
  const id = record()
  record(week, 1, id)
  const second = record(sun)
  expect(actual(d, p)).toBe(2)
  expect(forMonth(d, '2027-01')).toHaveLength(1)
  const third = record()
  expect(actual(d, p)).toBe(3)
  cancel(d, third)
  expect(status(p, actual(d, p), week)).toBe('達成')
  cancel(d, second)
  expect(status(p, actual(d, p), week)).toBe('取り組み中')
  expect(actual(d, d.plans[1])).toBe(0)
  expect(d.plans[1].target).toBe(2)
})
it('AC07/10/11/22 未来の再作成と休止、再開、終了', () => {
  const { d, v, p, g } = fixture()
  g.title = '改名'
  d.settings.baseYear = 2030
  revise(d, { ...v, ...stamp(), from: next, target: 3 }, week)
  sync(d, week)
  expect(p.target).toBe(2)
  expect(p.goalTitle).toBe('読書')
  expect(d.plans[1].target).toBe(3)
  const edit = (w: string, state: Version['state']) =>
    revise(d, { ...v, ...stamp(), from: add(w, 7), through: null, state }, w)
  edit(next, 'paused')
  sync(d, add(next, 21))
  expect(d.plans).toHaveLength(2)
  edit(add(next, 21), 'active')
  sync(d, add(next, 42))
  sync(d, add(next, 42))
  expect(d.plans).toHaveLength(5)
  edit(add(next, 42), 'ended')
  sync(d, add(next, 70))
  expect(validate(d).plans).toHaveLength(5)
})
it('AC08/09/12 対象外と範囲外の日付', () => {
  const { d, p, record } = fixture()
  expect(() => record(next)).toThrow()
  expect(() => record(add(week, -1))).toThrow()
  record()
  p.excludedAt = stamp().createdAt
  expect(stats(d, week).total).toBe(0)
  expect(() => record()).toThrow()
  p.excludedAt = null
  expect(actual(d, p)).toBe(1)
})
it('AC15/17 未評価とコピー', () => {
  const { d, g } = fixture()
  const scores = Object.fromEntries(keys.map((k) => [k, 2])) as Scores
  expect(summary(scores)).toBe('平均 2.0')
  scores.resilience = null
  expect(summary(scores)).toMatch('4 / 5')
  const copy = copyGoal(d, g)
  expect(copy.id).not.toBe(g.id)
  expect(d.versions).toHaveLength(1)
  expect(activeCriteria(d, copy)[0].id).not.toBe(d.criteria[0].id)
})
it('AC19 壊れた参照と重複の検出', () => {
  const { d, record } = fixture()
  record()
  const json = () => JSON.stringify({ ...d, exportedAt: new Date().toISOString() })
  expect(restore(json())).toEqual(d)
  expect(() => restore('bad')).toThrow()
  expect(() => restore('{"schemaVersion":9}')).toThrow()
  d.logs.push(d.logs[0])
  expect(() => restore(json())).toThrow()
  d.logs.pop()
  d.goals = []
  expect(() => restore(json())).toThrow()
  expect(csv([[' ="a",\nb']])).toBe('\ufeff"\' =""a"",\nb"')
})
it('AC21 精度とチェック', () => {
  for (const n of [0, -1, 0.3, NaN, Infinity]) expect(validAmount('minutes', n)).toBe(false)
  expect(validAmount('quantity', 0.01)).toBe(true)
  expect(validAmount('quantity', 1.001)).toBe(false)
  const { p, record, d } = fixture()
  p.type = 'check'
  const id = record()
  expect(() => record()).toThrow()
  cancel(d, id)
  record()
  expect(actual(d, p)).toBe(1)
})
it('基準の変更後も旧基準と根拠を保持', () => {
  const { d, g } = fixture()
  const old = d.criteria[0]
  d.evidence.push({
    ...stamp(),
    criterionId: old.id,
    date: sun,
    note: '事例',
    url: '',
    value: null,
    result: '未確認',
  })
  saveGoal(d, g, [{ ...old, title: '別の指標' }])
  expect(validate(d).criteria).toHaveLength(2)
  expect(d.criteria[0].archivedAt).toBeTruthy()
  expect(d.evidence[0].criterionId).toBe(old.id)
  expect(activeCriteria(d, g)[0].id).not.toBe(old.id)
})
it('任意量の整数換算と編集、日付形式と型を検証', () => {
  const { d, v, p, record } = fixture()
  d.plans.forEach((plan) => {
    plan.type = 'quantity'
  })
  v.type = 'quantity'
  const id = record(week, 0.1)
  record(sun, 0.2)
  expect(actual(d, p)).toBe(0.3)
  logAction(d, { id, planId: p.id, amount: 0.09, note: '', performedOn: sun }, sun, true)
  expect(actual(d, p)).toBe(0.29)
  expect(validate(d).logs).toHaveLength(2)
  expect(() => validate({ ...d, logs: [{ ...d.logs[0], amount: '3' }] })).toThrow()
  expect(() => validate({ ...d, logs: [{ ...d.logs[0], performedOn: '2027-02-30' }] })).toThrow()
})
it('タイムゾーン変更は来週から、過去ログは不変', () => {
  const { d, record } = fixture()
  record(sun)
  d.settings.pending = { timezone: 'America/New_York', from: next }
  sync(d, week)
  expect(d.plans[0].timezone).toBe('Asia/Tokyo')
  expect(d.plans[1].timezone).toBe('America/New_York')
  sync(d, next)
  expect(d.settings.timezone).toBe('America/New_York')
  expect(d.logs[0].performedOn).toBe(sun)
  expect(d.plans[0].timezone).toBe('Asia/Tokyo')
})
it('AC19 改訂・履歴・年次評価をJSONで往復', () => {
  const { d, g, v, record } = fixture()
  record(sun)
  revise(d, { ...v, ...stamp(), from: next, target: 4 }, week)
  sync(d, week, next)
  d.weekly.push({
    ...stamp(),
    week,
    good: '続いた',
    blockers: ['忙しかった'],
    blockerNote: '',
    improvements: '朝に試す',
    proposals: ['減らす'],
  })
  d.annual.push({
    ...stamp(),
    year: g.year,
    notes: '記録',
    entries: [
      {
        goalId: g.id,
        goalTitle: g.title,
        criteria: ['当時の基準'],
        assessment: '挑戦',
        result: '',
        actions: '音読',
        learning: '',
        wishes: '',
      },
    ],
  })
  g.title = '新しいタイトル'
  sync(d, week, next)
  const json = JSON.stringify({ ...d, exportedAt: new Date().toISOString() })
  const restored = restore(json)
  sync(restored, week, next)
  expect(restored).toEqual(d)
  expect(restored.annual[0].entries[0].goalTitle).toBe('読書')
  expect(restored.plans.map((p) => p.target)).toEqual([2, 4])
})
it('AC12 実行日が同じ週でも未来日は拒否し、過去週への追加は可能', () => {
  const { d, p } = fixture()
  const entry = { id: crypto.randomUUID(), planId: p.id, amount: 1, note: '', performedOn: sun }
  expect(() => logAction(d, entry, week)).toThrow()
  expect(d.logs).toHaveLength(0)
  logAction(d, entry, next)
  expect(actual(d, p)).toBe(1)
})
it('結果・希望と同じ名前のノルマを直接登録しない', () => {
  const { d, v } = fixture()
  d.criteria[0].control = '結果・希望'
  expect(() => revise(d, { ...v, ...stamp(), title: d.criteria[0].title, from: next }, week)).toThrow()
  expect(d.versions).toHaveLength(1)
})

import { merge, stableIds, track, readPacket, compare, Packet } from '../src/sync/replica'
const first = crypto.randomUUID(),
  second = crypto.randomUUID()
function initial(data = fresh()): Packet {
  return {
    protocol: 1,
    workspace: crypto.randomUUID(),
    data,
    versions: track(undefined, data, {}, first, 1),
  }
}
function edit(base: Packet, id: string, change: (d: Packet['data']) => void, counter = 2): Packet {
  const data = structuredClone(base.data)
  change(data)
  stableIds(data, base.data, base.workspace)
  return { ...base, data, versions: track(base.data, data, base.versions, id, counter) }
}
it('AC28 同時編集を解決して再送しても一意', () => {
  const base = initial(fixture().d)
  const left = edit(base, first, (d) => (d.goals[0].title = 'A'))
  const right = edit(base, second, (d) => (d.goals[0].title = 'B'))
  const goal = base.data.goals[0].id
  expect(compare(left.versions[goal].clock, right.versions[goal].clock)).toBe('concurrent')
  expect(merge(left, right, first, 3).conflicts).toHaveLength(1)
  const resolved = merge(left, right, first, 3, { [goal]: 'there' }).packet!
  expect(resolved.data.goals[0].title).toBe('B')
  expect(merge(left, resolved, first, 4).packet).toEqual(resolved)
  expect(merge(right, resolved, second, 4).packet).toEqual(resolved)
})
it('AC29/34/36 ワークスペースと版の検証', () => {
  const a = initial()
  expect(() => merge(a, initial(), first, 2)).toThrow()
  const invalid = structuredClone(a)
  invalid.data.categories[0].name = '別の名前'
  expect(() => merge(a, invalid, first, 2)).toThrow()
  expect(() => readPacket({ ...a, versions: {} })).toThrow()
  expect(() => readPacket({ ...a, protocol: 2 })).toThrow()
})
it('AC30/38 削除印と編集の競合', () => {
  const base = initial()
  const removed = edit(base, first, (d) => d.categories.pop())
  expect(merge(base, removed, second, 3).packet!.data.categories).toHaveLength(7)
  const other = edit(base, second, (d) => (d.categories.at(-1)!.name = '芸術'))
  expect(merge(removed, other, first, 3).conflicts).toHaveLength(1)
})
it('AC32 別々に生成されたプランとチェックの統合', () => {
  const { d, v } = fixture()
  v.type = 'check'
  v.target = 1
  d.plans = []
  const base = initial(d)
  function addCheck(d: Packet['data']) {
    sync(d, week)
    logAction(
      d,
      { id: crypto.randomUUID(), planId: d.plans[0].id, amount: 1, note: '', performedOn: sun },
      sun,
    )
  }
  const left = edit(base, first, addCheck),
    right = edit(base, second, addCheck)
  const both = merge(left, right, second, 3).packet!
  expect(both.data.plans).toHaveLength(1)
  expect(both.data.logs).toHaveLength(1)
  expect(merge(left, both, first, 4).packet!.data.logs).toHaveLength(1)
})
