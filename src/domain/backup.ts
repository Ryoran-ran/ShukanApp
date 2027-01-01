import { z } from 'zod'
import { DB, schema, ensure, byId, keys, items, statuses } from './model'
import { monday, yearOf } from './dates'
import { validAmount, actual, status, activeCriteria, describe } from './rules'

function unique(values: (string | number)[]) {
  ensure(new Set(values).size === values.length, 'IDまたは同じ期間のデータが重複しています。')
}
export function validate(source: unknown) {
  const result = schema.safeParse(source)
  if (!result.success)
    throw Error(
      '入力形式が正しくありません。必須項目・日付・数値を確認してください（' +
        result.error.issues[0].path.join('.') +
        '）。',
    )
  const d = result.data
  unique([
    d.settings.id,
    ...Object.values(d).flatMap((a) => (Array.isArray(a) ? a.map((r) => r.id) : [])),
  ])
  ensure(
    d.categories.some((c) => !c.archivedAt),
    '利用できる分野がありません。',
  )
  unique(d.themes.map((t) => t.year))
  unique(d.goalLinks.map((l) => l.goalId + l.milestoneId))
  for (const l of d.goalLinks) {
    const g = byId(d.goals, l.goalId)
    ensure(byId(d.milestones, l.milestoneId).year === g.year, '目標と節目の年度が異なります。')
  }
  unique(d.proposals.map((p) => JSON.stringify([p.bundleId, p.payload.kind, p.externalKey])))
  for (const { payload } of d.proposals)
    if (payload.kind === 'quota_draft') {
      byId(d.goals, payload.goalId)
      ensure(
        payload.type !== 'check' || payload.target === null || payload.target === 1,
        'チェック候補の目標量が不正です。',
      )
    }
  unique(d.planImports.map((x) => x.hash))
  unique(d.bindings.map((m) => JSON.stringify([m.bundleId, m.entity, m.externalKey])))
  const index = new Map<string, Set<string>>()
  for (const m of d.bindings) {
    if (!index.has(m.entity)) {
      const records = m.entity === 'settings' ? [d.settings] : d[m.entity]
      index.set(m.entity, new Set(records.map((x) => x.id)))
    }
    ensure(index.get(m.entity)?.has(m.localId), '人生計画の取込先が見つかりません。')
  }
  unique(d.imports.map((i) => i.hash))
  for (const batch of d.imports) {
    unique(batch.rows.map((r) => r.row))
    for (const row of batch.rows) {
      byId(d.visions, row.visionId)
      if (row.draftId) byId(d.goals, row.draftId)
    }
  }
  unique(d.milestones.map((m) => m.visionId + m.year))
  unique(d.plans.map((p) => p.quotaId + p.week))
  unique(d.weekly.map((r) => r.week))
  unique(d.monthly.map((r) => r.month))
  unique(d.confidence.map((r) => r.period))
  unique(d.targets.map((r) => r.year))
  unique(d.quarterly.map((r) => r.year + '-' + r.quarter))
  unique(d.annual.map((r) => r.year))
  for (const v of d.visions) byId(d.categories, v.categoryId)
  for (const m of d.milestones) byId(d.visions, m.visionId)
  for (const g of d.goals) {
    byId(d.categories, g.categoryId)
    if (g.visionId) byId(d.visions, g.visionId)
    if (g.milestoneId)
      ensure(byId(d.milestones, g.milestoneId).visionId === g.visionId, '節目の参照が不正です。')
    if (g.status !== 'draft')
      ensure(g.reason.trim() && activeCriteria(d, g).length, '目的と達成基準が必要です。')
  }
  for (const c of d.criteria) {
    byId(d.goals, c.goalId)
    ensure(
      c.type === '数値' ? c.value !== null && c.unit.trim() : c.value === null,
      '数値基準には目標値と単位が必要です。',
    )
  }
  for (const e of d.evidence) {
    const c = byId(d.criteria, e.criterionId)
    ensure(
      (c.type === '数値') === (e.value !== null) && (c.type !== '定性' || e.note.trim()),
      '実測値または具体例を入力してください。',
    )
  }
  for (const q of d.quotas) {
    const versions = d.versions
      .filter((v) => v.quotaId === q.id)
      .sort((a, b) => a.from.localeCompare(b.from))
    ensure(versions.length, 'ノルマの定義がありません。')
    versions
      .slice(1)
      .forEach((v, i) =>
        ensure(versions[i].through && versions[i].through! < v.from, '定義の期間が重複しています。'),
      )
  }
  for (const v of d.versions) {
    byId(d.quotas, v.quotaId)
    ensure(byId(d.goals, v.goalId).status !== 'draft', '下書きにノルマは登録できません。')
    ensure(
      v.type === 'quantity' || v.unit === (v.type === 'minutes' ? '分' : '回'),
      'ノルマの単位が不正です。',
    )
    ensure(
      validAmount(v.type, v.target) && (!v.through || v.through >= v.from),
      '目標量または適用期間が不正です。',
    )
  }
  const checks = new Set()
  for (const p of d.plans) {
    const v = byId(d.versions, p.versionId)
    ensure(
      v.state === 'active' &&
        v.from <= p.week &&
        (!v.through || p.week <= v.through) &&
        (['quotaId', 'goalId', 'target', 'title', 'type', 'reason', 'unit'] as const).every(
          (k) => p[k] === v[k],
        ),
      '週プランと定義が一致しません。',
    )
  }
  for (const l of d.logs) {
    const p = byId(d.plans, l.planId)
    ensure(
      monday(l.performedOn) === p.week && validAmount(p.type, l.amount),
      '実行日または記録量が不正です。',
    )
    if (!l.cancelledAt && p.type === 'check') {
      ensure(!checks.has(p.id), 'チェックが重複しています。')
      checks.add(p.id)
    }
  }
  for (const r of d.monthly) {
    unique(r.entries.map((e) => e.categoryId))
    r.entries.forEach((e) => byId(d.categories, e.categoryId))
  }
  for (const c of d.confidence)
    ensure(c.kind === 'baseline' ? c.period.length === 10 : c.period.length === 7, '評価日が不正です。')
  for (const r of [...d.quarterly, ...d.annual]) {
    unique(r.entries.map((e) => e.goalId))
    r.entries.forEach((e) => byId(d.goals, e.goalId))
  }
  return d
}
export function migrate(data: unknown): DB {
  if (
    data &&
    typeof data === 'object' &&
    'schemaVersion' in data &&
    (data.schemaVersion === 1 || data.schemaVersion === 2)
  ) {
    const old = data.schemaVersion === 1 ? { ...data, imports: [] } : data
    return validate({
      ...old,
      schemaVersion: 3,
      themes: [],
      goalLinks: [],
      proposals: [],
      bindings: [],
      planImports: [],
    })
  }
  return validate(data)
}
export function restore(text: string) {
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    throw Error('JSONファイルを読み取れません。')
  }
  ensure(raw?.format !== 'life-map-import', '人生計画JSONは「人生計画をインポート」から開いてください。')
  ensure([1, 2, 3].includes(raw?.schemaVersion), '対応していないバックアップのバージョンです。')
  const { exportedAt, ...data } = raw
  ensure(z.iso.datetime().safeParse(exportedAt).success, '出力日時が不正です。')
  return migrate(data)
}
export function period(d: DB) {
  const years = [
    ...d.themes.map((t) => t.year),
    ...d.goals.map((g) => g.year),
    ...d.plans.map((p) => yearOf(p.week)),
    ...d.milestones.map((m) => m.year),
    ...d.confidence.map((c) => yearOf(c.period)),
    ...d.weekly.map((r) => yearOf(r.week)),
    ...d.monthly.map((r) => yearOf(r.month)),
    ...[...d.targets, ...d.annual, ...d.quarterly].map((r) => r.year),
    ...d.evidence.map((e) => yearOf(e.date)),
  ].sort()
  return years.length ? years[0] + '年 〜 ' + years.at(-1) + '年' : '期間の指定なし'
}
export function csv(rows: (string | number | null)[][]) {
  return (
    '\ufeff' +
    rows
      .map((row) =>
        row
          .map((v) => {
            const safe =
              typeof v === 'string' && /^\s*[=+@\-＝＋－＠]|^[\t\r\n]/.test(v)
                ? "'" + v
                : String(v ?? '')
            return '"' + safe.replaceAll('"', '""') + '"'
          })
          .join(','),
      )
      .join('\r\n')
  )
}
export function reports(d: DB, now: string) {
  return {
    年間目標: [
      ['年度', '分野', '目標', '目的', '達成基準', '期限', '状態', '補足'],
      ...d.goals.map((g) => [
        g.year,
        byId(d.categories, g.categoryId).name,
        g.title,
        g.reason,
        activeCriteria(d, g).map(describe).join('\n'),
        g.due,
        statuses[g.status],
        g.notes,
      ]),
    ],
    週間履歴: [
      ['週初', '年間目標', 'ノルマ', '目的', '目標量', '実績', '単位', '状態', '対象外の理由'],
      ...d.plans.map((p) => [
        p.week,
        p.goalTitle,
        p.title,
        p.reason,
        p.target,
        actual(d, p),
        p.unit,
        status(p, actual(d, p), now),
        p.excludedReason,
      ]),
    ],
    自己評価: [
      ['年月', '区分', ...keys.map((k) => items[k][0])],
      ...d.confidence.map((c) => [
        c.period,
        c.kind === 'monthly' ? '月次' : '年初',
        ...keys.map((k) => c.scores[k]),
      ]),
    ],
  }
}
