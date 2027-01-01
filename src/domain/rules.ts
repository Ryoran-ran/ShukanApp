import { add, localDate } from './dates'
import { DB, Plan, Version, Log, Goal, Criterion, Scores, stamp, put, ensure, byId } from './model'

export function validAmount(type: Version['type'], amount: number) {
  const scaled = Math.round(amount * 100)
  return (
    amount > 0 &&
    Number.isSafeInteger(scaled) &&
    scaled / 100 === amount &&
    (type === 'quantity' || Number.isInteger(amount)) &&
    (type !== 'check' || amount === 1)
  )
}
export function todayIn(db: DB, week?: string, at = new Date()) {
  const { timezone, pending } = db.settings
  const now = localDate(timezone, at)
  return pending && (week ?? now) >= pending.from ? localDate(pending.timezone, at) : now
}
export function latest(db: DB) {
  return db.versions.filter((v) => !db.versions.some((n) => n.quotaId === v.quotaId && n.from > v.from))
}
export function revise(db: DB, v: Version, now: string) {
  const old = latest(db).find((o) => o.quotaId === v.quotaId)
  ensure(v.from === add(now, 7) || (!old && v.from === now), '適用週を確認してください。')
  ensure(!v.through || v.through >= v.from, '終了週が開始週より前です。')
  ensure(validAmount(v.type, v.target), '目標量を確認してください。')
  ensure(
    v.state !== 'active' ||
      !db.criteria.some(
        (c) =>
          !c.archivedAt &&
          c.goalId === v.goalId &&
          c.control === '結果・希望' &&
          c.title.trim() === v.title.trim(),
      ),
    '希望する結果とは別に、自分で実行できる行動を入力してください。',
  )
  if (!old) db.quotas.push({ ...stamp(), id: v.quotaId })
  else if (old.from === v.from) db.versions.splice(db.versions.indexOf(old), 1)
  else if (!old.through || old.through >= v.from)
    Object.assign(old, { through: add(v.from, -7) }, stamp(old))
  db.versions.push(v)
}
// Preserve opened weeks. Only unrecorded future plans may be rebuilt.
export function sync(db: DB, now: string, selected = now) {
  const { settings } = db
  if (settings.pending && now >= settings.pending.from) {
    Object.assign(settings, stamp(settings), { timezone: settings.pending.timezone, pending: null })
  }
  const future = new Set(db.plans.filter((p) => p.week > now).map((p) => p.week))
  if (selected > now) future.add(selected)
  const plans = new Map(db.plans.map((p) => [p.quotaId + p.week, p]))
  const recorded = new Set(db.logs.map((l) => l.planId))
  for (const [key, p] of plans) if (p.week > now && !recorded.has(p.id)) plans.delete(key)
  const previous = new Map(db.plans.map((p) => [p.quotaId + p.week, p]))
  for (const v of db.versions) {
    if (v.state !== 'active') continue
    const g = byId(db.goals, v.goalId)
    function create(week: string) {
      const key = v.quotaId + week
      if (plans.has(key) || week < v.from || (v.through && week > v.through)) return
      const timezone =
        settings.pending && week >= settings.pending.from ? settings.pending.timezone : settings.timezone
      const categoryName = byId(db.categories, g.categoryId).name
      const old = previous.get(key)
      if (
        old &&
        old.versionId === v.id &&
        old.goalTitle === g.title &&
        old.timezone === timezone &&
        old.categoryName === categoryName
      ) {
        plans.set(key, old)
        return
      }
      plans.set(key, {
        ...stamp(old),
        week,
        timezone,
        quotaId: v.quotaId,
        versionId: v.id,
        title: v.title,
        reason: v.reason,
        type: v.type,
        unit: v.unit,
        target: v.target,
        goalId: g.id,
        goalTitle: g.title,
        categoryName,
        excludedAt: null,
        excludedReason: '',
      })
    }
    for (let w = v.from; w <= now && (!v.through || w <= v.through); w = add(w, 7)) create(w)
    future.forEach(create)
  }
  db.plans = [...plans.values()]
}
export function logsFor(db: DB, p: Plan) {
  return db.logs.filter((l) => l.planId === p.id && !l.cancelledAt)
}
export function actual(db: DB, p: Plan) {
  return logsFor(db, p).reduce((n, l) => n + Math.round(l.amount * 100), 0) / 100
}
export function stats(db: DB, week: string) {
  const plans = db.plans.filter((p) => p.week === week)
  const active = plans.filter((p) => !p.excludedAt)
  const done = active.filter((p) => actual(db, p) >= p.target).length
  return { plans, done, total: active.length, excluded: plans.length - active.length }
}
export function status(p: Plan, value: number, now: string) {
  return p.excludedAt
    ? '対象外'
    : value >= p.target
      ? '達成'
      : p.week < now
        ? '今週は未達成'
        : p.week > now
          ? '予定'
          : '取り組み中'
}
export function logAction(
  db: DB,
  input: Pick<Log, 'id' | 'planId' | 'performedOn' | 'amount' | 'note'>,
  today: string,
  editing = false,
) {
  const old = db.logs.find((l) => l.id === input.id)
  if (old && !editing) return
  const p = byId(db.plans, input.planId)
  ensure(
    editing ? old && !old.cancelledAt && old.planId === p.id : !p.excludedAt,
    '対象外または無効な記録です。',
  )
  ensure(validAmount(p.type, input.amount), '正しい記録量を入力してください。')
  ensure(
    input.performedOn >= p.week &&
      input.performedOn <= add(p.week, 6) &&
      input.performedOn <= today &&
      /^\d{4}-\d{2}-\d{2}$/.test(input.performedOn) &&
      add(input.performedOn, 0) === input.performedOn,
    '実行日は対象週内で今日以前を選んでください。',
  )
  ensure(
    p.type !== 'check' || !logsFor(db, p).some((l) => l.id !== input.id),
    'すでにチェック済みです。',
  )
  put(db.logs, {
    ...stamp(old),
    ...input,
    recordedAt: old?.recordedAt ?? new Date().toISOString(),
    cancelledAt: null,
  })
}
export function cancel(db: DB, id: string) {
  const l = byId(db.logs, id)
  Object.assign(l, stamp(l), { cancelledAt: new Date().toISOString() })
}
export function forMonth(db: DB, month: string) {
  return db.logs.filter((l) => !l.cancelledAt && l.performedOn.startsWith(month))
}
export function summary(scores: Scores) {
  const values = Object.values(scores).filter((n): n is number => n !== null)
  return values.length === 5
    ? '平均 ' + (values.reduce((a, b) => a + b, 0) / 5).toFixed(1)
    : values.length + ' / 5項目評価済み'
}
export function activeCriteria(db: DB, goal: Goal) {
  return db.criteria.filter((c) => c.goalId === goal.id && !c.archivedAt)
}
export function describe(c: Criterion) {
  return [
    c.title,
    c.control,
    c.type === '数値' ? String(c.value) + c.unit + c.comparison : c.type,
    c.description,
  ]
    .filter(Boolean)
    .join(' ・ ')
}
export function saveGoal(db: DB, goal: Goal, criteria: Criterion[]) {
  put(db.goals, goal)
  for (const old of activeCriteria(db, goal)) {
    const next = criteria.find((c) => c.id === old.id)
    if (
      next &&
      (['title', 'control', 'type', 'value', 'unit', 'comparison', 'description'] as const).every(
        (k) => next[k] === old[k],
      )
    )
      continue
    Object.assign(old, stamp(old), { archivedAt: new Date().toISOString() })
    if (next) {
      Object.assign(next, stamp())
      for (const binding of db.bindings)
        if (binding.entity === 'criteria' && binding.localId === old.id)
          Object.assign(binding, stamp(binding), { localId: next.id })
    }
  }
  for (const c of criteria) put(db.criteria, { ...c, goalId: goal.id })
}
export function copyGoal(db: DB, g: Goal) {
  const goal = { ...g, ...stamp(), year: g.year + 1, due: null, status: 'not_started' as const }
  saveGoal(
    db,
    goal,
    activeCriteria(db, g).map((c) => ({ ...c, ...stamp() })),
  )
  return goal
}
