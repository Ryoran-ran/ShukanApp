import { categoryName, normalize } from './matching'
import { v5 } from 'uuid'
import { add, monday } from '../dates'
import { validate } from '../backup'
import { DB, ensure, keys, put, stamp } from '../model'
import { todayIn } from '../rules'
import { business, canonical, control, Input, measurement, sha } from './parse'

type Binding = DB['bindings'][number]
type Table = Binding['entity']
type Bag = Binding['source']
type Value = Bag[string]
type Row = { id: string; createdAt: string; updatedAt: string }
type Strategy = 'new' | 'reuse' | 'skip'
export type Decisions = Record<
  string,
  { mode?: Strategy; fields?: Record<string, { action: 'take' | 'keep' | 'edit'; value?: Value }> }
>
export type Field = {
  name: string
  value: Value
  current?: Value
  accepted: boolean
  prior?: Value
  diff: boolean
  conflict: boolean
  localEdit: boolean
  decision?: 'take' | 'keep' | 'edit'
}
export type PreviewRow = {
  key: string
  entity: Table
  group: string
  label: string
  mode: Strategy
  fields: Field[]
  duplicate?: string
  blocked?: string
  state: string
  source?: string | null
  details?: string
}
export type Context = { workspace: string; versions: Record<string, { deletedAt: string | null }> }
type Options = {
  entity: Table
  external: string
  label: string
  group: string
  fields: Bag
  defaults?: object
  refs?: Bag
  businessId?: string
  match?: Row
  duplicate?: string
  blocked?: string
  source?: string | null
  details?: string
  guard?: boolean
}
const flattened = (entity: Table, row: Row): Bag => {
  if (entity === 'confidence') {
    const c = row as DB['confidence'][number]
    return {
      ...c.scores,
      note: c.note ?? '',
      ...Object.fromEntries(keys.map((k) => ['reason_' + k, c.reasons[k]])),
    }
  }
  if (entity === 'proposals') {
    const p = (row as DB['proposals'][number]).payload
    return p.kind === 'confidence_target'
      ? p.scores
      : { title: p.title, reason: p.reason, type: p.type, target: p.target, unit: p.unit }
  }
  return { ...(row as unknown as Bag) }
}
function patch(entity: Table, row: Row, values: Bag, d: DB) {
  if (entity === 'confidence' || entity === 'proposals') {
    const data =
      entity === 'confidence'
        ? (row as DB['confidence'][number])
        : (row as DB['proposals'][number]).payload
    if ('scores' in data) {
      for (const key of keys) {
        if (key in values) data.scores[key] = values[key] as number | null
        if ('reasons' in data && 'reason_' + key in values)
          data.reasons[key] = String(values['reason_' + key])
      }
      if ('note' in values && 'reasons' in data) data.note = String(values.note)
    } else Object.assign(data, values)
  } else if (entity === 'settings') {
    const { timezone, ...others } = values
    if (timezone)
      d.settings.pending =
        timezone === d.settings.timezone
          ? null
          : { timezone: String(timezone), from: add(monday(todayIn(d)), 7) }
    Object.assign(row, others)
  } else Object.assign(row, values)
}
export function previewPlan(input: Input, original: DB, ctx: Context, choices: Decisions = {}) {
  const { bundle: b, hash } = input
  const d = structuredClone(original)
  const existing = d.planImports.find((p) => p.hash === hash)
  const warnings = [...input.warnings]
  const reusedRevision = d.planImports.some(
    (p) => p.bundleId === b.bundleId && p.revision === b.revision && p.hash !== hash,
  )
  if (reusedRevision)
    warnings.push('同じ系列・改訂番号で異なる内容がすでにあります。差分を確認してください。')
  const rows: PreviewRow[] = [],
    accepted = new Set(existing?.accepted),
    pending = new Set<string>(),
    resolutions = new Set(existing?.resolutions)
  const updated: Binding[] = []

  const maps = new Map(
    d.bindings.filter((m) => m.bundleId === b.bundleId).map((m) => [m.entity + ':' + m.externalKey, m]),
  )
  const counts = { added: 0, changed: 0, linked: 0 }
  const at = new Date().toISOString()
  const uid = (...parts: (string | number)[]) => v5(JSON.stringify(parts), ctx.workspace)
  const claimed = new Set<string>()
  const available = new Map<string, Row>()
  for (const [t, items] of Object.entries(d)) {
    if (Array.isArray(items)) for (const row of items) available.set(t + ':' + row.id, row)
  }
  available.set('settings:' + d.settings.id, d.settings)
  const insert = (table: Table, row: Row) => {
    if (table === 'settings') Object.assign(d.settings, row)
    else (d[table] as Row[]).push(row)
    available.set(table + ':' + row.id, row)
  }
  function stage(o: Options): string | undefined {
    const { entity, external, fields, group, label } = o
    const key = entity + ':' + external
    const binding = maps.get(key),
      choice = choices[key]
    const id = o.businessId ?? uid('entity', entity, b.bundleId, external)
    const duplicate = !binding ? o.duplicate : undefined
    const mode =
      choice?.mode ??
      (duplicate || (o.guard && !binding && !o.match) ? 'skip' : o.match || binding ? 'reuse' : 'new')
    const desired = binding?.localId ?? (mode === 'new' && duplicate ? id : (o.match?.id ?? id))
    const old = available.get(entity + ':' + desired)
    let blocked = o.blocked
    if (
      ((binding || Object.keys(fields).some((name) => accepted.has(key + '/' + name))) && !old) ||
      ctx.versions[desired]?.deletedAt
    )
      blocked = '削除済み'
    if (
      old &&
      (('archivedAt' in old && old.archivedAt) || ('status' in old && old.status === 'archived'))
    )
      blocked = 'アーカイブ済み'
    if (old && entity === 'proposals') {
      const p = old as DB['proposals'][number]
      const target = (o.defaults as typeof p).payload
      if (p.status !== 'pending') blocked = '確認済み'
      if (
        p.payload.kind === 'quota_draft' &&
        target.kind === 'quota_draft' &&
        p.payload.goalId !== target.goalId
      )
        blocked = '目標が異なります'
    }
    if (old && entity === 'milestones') {
      const m = old as DB['milestones'][number],
        target = o.defaults as typeof m
      if (m.visionId !== target.visionId || m.year !== target.year)
        blocked = '節目の年・所属が異なります'
    }
    if (old && entity === 'goals') {
      const goal = old as DB['goals'][number],
        target = o.defaults as typeof goal
      if (
        goal.year !== target.year ||
        goal.categoryId !== target.categoryId ||
        goal.visionId !== target.visionId
      )
        blocked = '年度・所属が異なります'
    }
    if (
      old &&
      entity === 'visions' &&
      (old as DB['visions'][number]).categoryId !== (o.defaults as DB['visions'][number]).categoryId
    )
      blocked = '分野が異なります'
    if (
      old &&
      entity === 'criteria' &&
      (old as DB['criteria'][number]).goalId !== (o.defaults as DB['criteria'][number]).goalId
    )
      blocked = '目標が異なります'
    if (
      old &&
      entity === 'confidence' &&
      (old as DB['confidence'][number]).period !== (o.defaults as DB['confidence'][number]).period
    )
      blocked = '評価の期間が異なります'
    if (claimed.has(desired)) blocked = '同じ取込先が選択済みです'
    const skipped = !!blocked || mode === 'skip'
    const current = old ? flattened(entity, old) : {}
    if (entity === 'settings' && d.settings.pending) current.timezone = d.settings.pending.timezone
    const prev = binding?.source ?? {}
    const source = { ...prev },
      write: Bag = {}
    const parts: Field[] = []
    const editable = !skipped
    for (const [name, value] of Object.entries(fields)) {
      const token = key + '/' + name,
        prior = prev[name]
      const local = current[name] ?? (old ? (typeof value === 'string' ? '' : null) : undefined)
      const already = accepted.has(token)
      const localEdit = !!old && prior === value && local !== value
      const diff = !!old && !already && prior !== value && local !== value
      const conflict = diff && (entity === 'confidence' || (prior !== undefined && prior !== local))
      const option = choice?.fields?.[name]
      const decision = option?.action
      parts.push({
        name,
        value,
        accepted: already,
        current: local,
        prior,
        diff,
        conflict,
        localEdit,
        decision,
      })
      if (already) continue
      if (skipped || (diff && !decision)) {
        pending.add(token)
        continue
      }
      if (decision === 'edit' || decision === 'keep') resolutions.add(token + ':' + decision)
      if (conflict && decision === 'take') resolutions.add(token + ':take')
      if (!old || (diff && decision === 'take') || (decision === 'edit' && !localEdit)) {
        const selected = decision === 'edit' ? (option?.value ?? null) : value
        if (selected !== local) write[name] = selected
      }
      accepted.add(token)
      source[name] = value
    }
    const state = blocked
      ? 'スキップ'
      : duplicate
        ? '重複候補'
        : !old
          ? '新規'
          : parts.some((f) => f.conflict)
            ? '競合'
            : parts.some((f) => f.diff)
              ? '変更候補'
              : '変更なし'
    rows.push({
      key,
      entity,
      group,
      label,
      mode,
      fields: parts,
      duplicate,
      blocked,
      state,
      source: o.source,
      details: o.details,
    })
    if (!editable) return
    claimed.add(desired)
    if (parts.every((p) => p.accepted)) return old?.id
    let localId = desired
    if (!old || Object.keys(write).length) {
      const row = old ?? { ...o.defaults, id: desired, createdAt: at, updatedAt: at }
      let output = row
      if (old && entity === 'criteria') {
        // A new criterion version keeps prior evidence attached to its original ID.
        localId = uid('criterion', b.bundleId, external, hash, desired)
        output = { ...old, id: localId, createdAt: at }
        Object.assign(old, { updatedAt: at, archivedAt: at })
      }
      if (
        entity === 'criteria' &&
        write.type &&
        write.type !== '数値' &&
        choice?.fields?.type?.action === 'edit'
      ) {
        write.value = null
        write.unit = ''
      }
      patch(entity, output, write, d)
      output.updatedAt = at
      if (!old || output !== old) insert(entity, output)
      if (old) counts.changed++
      else counts.added++
    }
    if (
      (!binding || canonical(source) !== canonical(prev) || localId !== binding.localId) &&
      Object.keys(source).length
    ) {
      const record: Binding = {
        id: binding?.id ?? uid('binding', b.bundleId, key),
        createdAt: binding?.createdAt ?? at,
        updatedAt: at,
        bundleId: b.bundleId,
        entity,
        externalKey: external,
        localId,
        revision: b.revision,
        source,
        refs: o.refs ?? {},
        sourceHash: '0'.repeat(64),
      }
      if (binding) Object.assign(binding, record)
      else d.bindings.push(record)
      updated.push(binding ?? record)
      if (old && !Object.keys(write).length) counts.linked++
    }
    return localId
  }
  const base = b.settings.baseYear
  const categoryIds = new Map<string, string | undefined>(),
    visionIds = new Map<string, string | undefined>(),
    milestoneIds = new Map<string, string | undefined>(),
    goalIds = new Map<string, string | undefined>()
  const names = new Map(b.categories.map((c) => [c.key, c.name]))
  const groupOf = (k: string) => names.get(k)!
  const missing = '親項目が未選択です'
  stage({
    entity: 'settings',
    external: 'settings',
    group: '基本設定',
    label: '基準年・年初年齢・タイムゾーン',
    match: d.settings,
    fields: { baseYear: base, age: b.settings.baseAgeAtJan1, timezone: b.settings.timezone },
  })
  for (const t of b.annualThemes)
    stage({
      entity: 'themes',
      external: String(t.year),
      group: '基本設定',
      label: t.year + '年のテーマ',
      match: d.themes.find((x) => x.year === t.year),
      businessId: v5('theme:' + t.year, ctx.workspace),
      fields: { theme: t.theme, statement: t.statement },
      defaults: { year: t.year },
    })
  for (const c of [...b.categories].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const name = categoryName(c.name)
    const match = d.categories.find((x) => categoryName(x.name) === name)
    categoryIds.set(
      c.key,
      stage({
        entity: 'categories',
        external: c.key,
        group: c.name,
        label: c.name,
        match,
        businessId: v5('category:' + name, d.settings.id),
        fields: { name: name === '精神・価値観' ? name : c.name },
        defaults: { archivedAt: null },
        refs: { name: c.name, sortOrder: c.sortOrder },
      }),
    )
  }
  for (const v of b.visions) {
    const categoryId = categoryIds.get(v.categoryKey)
    const fromExcel = original.imports
      .flatMap((b) => b.rows)
      .find(
        (r) =>
          r.row === v.excelRow &&
          categoryName(r.category) === categoryName(v.excelCategory ?? groupOf(v.categoryKey)) &&
          normalize(r.hint) === normalize(v.title),
      )
    const matches = original.visions.filter(
      (x) => x.categoryId === categoryId && normalize(x.title) === normalize(v.title),
    )
    const match =
      original.visions.find((x) => x.id === fromExcel?.visionId && x.categoryId === categoryId) ??
      (matches.length === 1 ? matches[0] : undefined)
    const id = stage({
      entity: 'visions',
      external: v.key,
      group: groupOf(v.categoryKey),
      label: v.title,
      source: v.idealSource,
      match,
      duplicate: match
        ? (fromExcel ? 'Excel ' + fromExcel.row + '行目' : '同じ分野・タイトルの理想像') +
          '　' +
          match.title
        : matches.length
          ? '対応先が複数あるため別の理想としてのみ追加できます'
          : undefined,
      blocked: categoryId ? undefined : missing,
      fields: {
        title: v.title,
        current: v.currentState ?? '',
        ideal: v.idealState ?? '',
        reason: v.reason ?? '',
        success: v.successDescription ?? '',
        targetYear: v.targetYear,
        idealSource: v.idealSource,
      },
      defaults: { categoryId, archivedAt: null },
      refs: { excelCategory: v.excelCategory, excelRow: v.excelRow, source: v.idealSource },
    })
    visionIds.set(v.key, id)
  }
  const visionMap = new Map(b.visions.map((v) => [v.key, v]))
  for (const m of b.milestones) {
    const visionId = visionIds.get(m.visionKey),
      v = visionMap.get(m.visionKey)!
    const match = d.milestones.find((x) => x.visionId === visionId && x.year === m.year)
    const age = b.settings.baseAgeAtJan1
    milestoneIds.set(
      m.key,
      stage({
        entity: 'milestones',
        external: m.key,
        group: groupOf(v.categoryKey),
        label:
          m.year + '年' + (age === null ? '' : '・' + (age + m.year - base) + '歳') + '　' + v.title,
        match,
        businessId: v5(visionId + ':' + m.year, ctx.workspace),
        blocked: visionId ? undefined : missing,
        fields: { description: m.description, control: control[m.controllability] },
        defaults: { visionId, year: m.year },
        refs: { excelCell: m.excelCell },
        source: m.excelCell ? 'excel' : null,
      }),
    )
  }
  for (const g of b.annualGoals) {
    const categoryId = categoryIds.get(g.categoryKey),
      visionId = g.visionKey ? visionIds.get(g.visionKey) : null
    const group = groupOf(g.categoryKey)
    const related = g.relatedMilestoneKeys.map((k) => milestoneIds.get(k)).filter(Boolean)
    const candidates = original.goals.filter(
      (x) =>
        x.year === g.year &&
        x.categoryId === categoryId &&
        x.visionId === visionId &&
        (normalize(x.title) === normalize(g.title) ||
          (x.milestoneId && related.includes(x.milestoneId)) ||
          original.goalLinks.some((l) => l.goalId === x.id && related.includes(l.milestoneId))),
    )
    const match = candidates.length === 1 ? candidates[0] : undefined
    const goalId = stage({
      entity: 'goals',
      external: g.key,
      group,
      label: g.year + '年　' + g.title,
      match,
      duplicate: match
        ? '既存の目標　' + match.title
        : candidates.length
          ? '対応先が複数あります'
          : undefined,
      blocked: !categoryId || (g.visionKey && !visionId) ? missing : undefined,
      fields: {
        title: g.title,
        reason: g.reason ?? '',
        notes: g.notes ?? '',
        reasonSource: g.reasonSource,
      },
      defaults: {
        categoryId,
        visionId,
        year: g.year,
        status: 'draft',
        priority: '',
        due: null,
        milestoneId: null,
      },
      source: g.reasonSource,
      details: !g.reason ? '理由未設定' : undefined,
    })
    goalIds.set(g.key, goalId)
    const active = d.goals.find((x) => x.id === goalId)?.status !== 'draft'
    for (const c of g.criteria) {
      const candidates = original.criteria.filter(
        (x) => x.goalId === goalId && !x.archivedAt && normalize(x.title) === normalize(c.title),
      )
      const match = candidates.length === 1 ? candidates[0] : undefined
      stage({
        entity: 'criteria',
        external: c.key,
        group,
        label: c.title,
        details: g.title,
        match,
        duplicate: candidates.length ? '同じ文言の基準があります' : undefined,
        guard: active,
        source: c.source,
        blocked: !goalId ? missing : undefined,
        fields: {
          title: c.title,
          control: control[c.controllability],
          type: measurement[c.measurementType],
          value: c.targetValue ?? null,
          unit: c.unit ?? '',
          comparison: c.comparison ? { gte: '以上', lte: '以下', eq: '等しい' }[c.comparison] : '以上',
          source: c.source,
          confidenceItem: c.confidenceItem,
        },
        defaults: { goalId, description: '', archivedAt: null },
        refs: { source: c.source, confidenceItem: c.confidenceItem },
      })
    }
    for (const k of g.relatedMilestoneKeys) {
      const milestoneId = milestoneIds.get(k)
      const match = d.goalLinks.find((l) => l.goalId === goalId && l.milestoneId === milestoneId)
      stage({
        entity: 'goalLinks',
        external: g.key + ':' + k,
        group,
        label: g.title,
        details: b.milestones.find((m) => m.key === k)?.description,
        guard: active,
        match,
        blocked: goalId && milestoneId ? undefined : missing,
        businessId: uid('link', String(goalId), String(milestoneId)),
        fields: { goalId: goalId ?? null, milestoneId: milestoneId ?? null },
        defaults: { goalId, milestoneId },
      })
    }
  }
  for (const a of b.confidenceAssessments) {
    if (!keys.some((k) => a.scores[k] !== null)) continue
    const period = a.dateOrMonth
    const fields: Bag = { ...a.scores, note: a.note ?? '' }
    for (const k of keys) fields['reason_' + k] = a.evidenceByItem[k] ?? ''
    stage({
      entity: 'confidence',
      external: a.key,
      group: '自信の自己評価',
      label: period + (a.kind === 'baseline' ? '　初期評価' : '　月次評価'),
      fields,
      match: d.confidence.find((x) => x.period === period),
      businessId: v5('score:' + period, ctx.workspace),
      defaults: { kind: a.kind, period, scores: {}, reasons: {} },
    })
  }
  for (const target of b.confidenceTargets) {
    const external = 'target:' + target.year
    stage({
      entity: 'proposals',
      external,
      group: '未確認の候補',
      label: target.year + '年末の目標点',
      fields: target.scores,
      defaults: {
        bundleId: b.bundleId,
        externalKey: external,
        status: 'pending',
        payload: { kind: 'confidence_target', year: target.year, scores: {} },
      },
    })
  }
  for (const q of b.quotaDrafts) {
    const external = 'quota:' + q.key,
      goalId = goalIds.get(q.annualGoalKey)
    stage({
      entity: 'proposals',
      external,
      group: '未確認の候補',
      label: q.title,
      blocked: goalId ? undefined : missing,
      fields: {
        title: q.title,
        reason: q.reason ?? '',
        type: q.measurementType === 'duration' ? 'minutes' : q.measurementType,
        target: q.target,
        unit: q.unit ?? '',
      },
      defaults: {
        bundleId: b.bundleId,
        externalKey: external,
        status: 'pending',
        payload: { kind: 'quota_draft', goalId },
      },
    })
  }
  const changed = counts.added + counts.changed + counts.linked
  const complete = !!existing && !existing.pending.length
  async function finish(confirmed = false) {
    ensure(!reusedRevision || confirmed, '同じ改訂番号の差分を確認してください。')
    ensure(!complete && accepted.size, '取込対象がありません。')
    ensure(
      changed || accepted.size !== (existing?.accepted.length ?? 0),
      '新しく採用する項目がありません。',
    )
    business(b)
    ensure((await sha(b)) === hash, 'ファイルの内容が変わりました。再選択してください。')
    await Promise.all(
      updated.map(async (binding) => {
        binding.sourceHash = await sha(binding.source)
      }),
    )
    put(d.planImports, {
      ...stamp(existing),
      id: existing?.id ?? uid('plan', hash),
      bundleId: b.bundleId,
      revision: b.revision,
      year: base,
      hash,
      accepted: [...accepted],
      pending: [...pending],
      resolutions: [...resolutions],
    })
    return validate(d)
  }
  return {
    rows,
    counts,
    changed,
    complete,
    resuming: !!existing && !complete,
    pending: pending.size,
    reusedRevision,
    warnings,
    finish,
    canApply:
      !complete &&
      !!accepted.size &&
      (changed > 0 || accepted.size !== (existing?.accepted.length ?? 0)),
  }
}
