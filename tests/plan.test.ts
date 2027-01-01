import { expect, it } from 'vitest'
import { fresh } from '../src/domain/model'
import { parsePlan, canonical } from '../src/domain/portable/parse'
import { previewPlan, Decisions } from '../src/domain/portable/plan'
import { existing, applyExcel } from '../src/domain/excel'
import { restore, validate } from '../src/domain/backup'
import { merge, readPacket, stableIds, track } from '../src/sync/replica'
import { sample, planFile } from './plan-fixture'
const ctx = { workspace: crypto.randomUUID(), versions: {} }
const settings: Decisions = {
  'settings:settings': { fields: { age: { action: 'take' }, baseYear: { action: 'take' } } },
}
const input = () => parsePlan(planFile().buffer)
it('I02 I07 I08 I11 再読込・別期間・未承認・バックアップ', async () => {
  const a = await input()
  const orig = fresh()
  const p = previewPlan(a, orig, ctx, settings)
  const d = await p.finish()
  expect(orig.goals).toHaveLength(0)
  expect(d.categories).toHaveLength(8)
  expect(d.goals[0].status).toBe('draft')
  expect(d.criteria[0].control).toBe('結果・希望')
  expect(d.goalLinks[0].milestoneId).toBe(d.milestones[0].id)
  expect(d.confidence.map((x) => x.period)).toEqual(['2027-01-01', '2027-01'])
  expect(d.proposals).toHaveLength(2)
  expect(d.quotas.length + d.logs.length + d.targets.length).toBe(0)
  const again = await parsePlan(Buffer.from('  ' + canonical(a.bundle) + '\n'))
  expect(again.hash).toBe(a.hash)
  expect(previewPlan(again, d, ctx)).toMatchObject({ complete: true, canApply: false, changed: 0 })
  const text = JSON.stringify({ ...d, exportedAt: new Date().toISOString() })
  expect(restore(text)).toEqual(d)
  expect(() => restore(canonical(a.bundle))).toThrow('人生計画')
  await expect(parsePlan(Buffer.from(text))).rejects.toThrow('バックアップ')
  const legacy = JSON.parse(text)
  for (const k of ['themes', 'bindings', 'goalLinks', 'planImports', 'proposals']) delete legacy[k]
  legacy.schemaVersion = 2
  expect(restore(JSON.stringify(legacy)).schemaVersion).toBe(3)
})
it('I03 I10 部分採用・再開・競合・削除印・改訂番号', async () => {
  const a = await input()
  const d = await previewPlan(a, fresh(), ctx, { 'visions:v1': { mode: 'skip' } }).finish()
  expect(d.goals.length + d.criteria.length + d.goalLinks.length + d.visions.length).toBe(0)
  expect(d.planImports[0].pending.length).toBeGreaterThan(0)
  const full = await previewPlan(a, d, ctx, settings).finish()
  expect(full.confidence).toHaveLength(2)
  expect(full.planImports).toHaveLength(1)
  expect(full.planImports[0].pending).toEqual([])
  const old = full.goals[0]
  old.title = '本人編集'
  old.reason = '眺め'
  old.status = 'achieved'
  const b = sample()
  b.annualGoals[0].title = '新しい案'
  b.annualGoals[0].criteria[0].title = '蕾がついた'
  const edit = await parsePlan(planFile(b).buffer)
  const p = previewPlan(edit, full, ctx)
  expect(p.rows.find((r) => r.key === 'goals:g1')?.state).toBe('競合')
  await expect(p.finish()).rejects.toThrow('改訂番号')
  const held = await p.finish(true)
  expect(held.goals[0]).toEqual(old)
  expect(previewPlan(edit, held, ctx).canApply).toBe(false)
  const resolved = await previewPlan(edit, held, ctx, {
    'goals:g1': { fields: { title: { action: 'edit', value: '手で修正' } } },
    'criteria:c1': { fields: { title: { action: 'take' } } },
  }).finish(true)
  expect(resolved.goals[0]).toMatchObject({
    id: old.id,
    title: '手で修正',
    reason: '眺め',
    status: 'achieved',
  })
  expect(resolved.criteria.filter((c) => !c.archivedAt)).toHaveLength(1)
  expect(resolved.criteria[0].archivedAt).toBeTruthy()
  const tomb = { ...ctx, versions: { [old.id]: { deletedAt: new Date().toISOString() } } }
  const blocked = previewPlan(a, fresh(), tomb)
  expect(blocked.rows.find((r) => r.key === 'goals:g1')?.blocked).toBe('削除済み')
  expect((await blocked.finish()).goals).toHaveLength(0)
})
it('I04 ExcelとJSONの双方向照合', async () => {
  const row = {
    row: 7,
    category: '仕事',
    hint: '園芸',
    values: {
      current: '小さな庭',
      ideal: '美しい庭',
      reason: '景色',
      success: '花を見る',
      '2027': '花を植える',
    },
    cells: ['E7'],
  }
  const book = {
    filename: 'garden.xlsx',
    hash: 'a'.repeat(64),
    baseYear: 2027,
    age: 20,
    rows: [row],
    warnings: [],
  }
  const f = new FormData()
  f.set('mode7', 'new')
  f.set('draft7', 'on')
  const d = fresh()
  applyExcel(d, book, f)
  const a = await input()
  const p = previewPlan(a, d, ctx)
  expect(p.rows.find((r) => r.key === 'visions:v1')?.mode).toBe('skip')
  const together = await previewPlan(a, d, ctx, {
    'visions:v1': { mode: 'reuse' },
    'goals:g1': { mode: 'reuse' },
  }).finish()
  expect(together.goals[0].reason).toBe('景色')
  const reverse = await previewPlan(a, fresh(), ctx).finish()
  expect(existing(reverse, row).fromJSON).toBe(true)
  f.set('mode7', 'keep')
  f.set('draftMode7', 'reuse')
  applyExcel(reverse, book, f)
  for (const item of [together, reverse]) {
    validate(item)
    for (const rows of [item.visions, item.milestones, item.goals, item.criteria])
      expect(rows).toHaveLength(1)
    expect(item.imports[0].rows[0].draftId).toBe(item.goals[0].id)
  }
})
it('I05 不正な構造・参照・日時・重複キーと上限', async () => {
  const text = JSON.stringify(sample())
  for (const [s, where] of [
    [text.replace('2027-01-01', '2027-02-30'), '/confidenceAssessments/0/dateOrMonth'],
    [text.replace('"visionKey":"v1"', '"visionKey":"xx"'), '/milestones/0/visionKey'],
    [text.replace('"revision":1', '"revision":1,"revision":1'), '/revision'],
    [text.replace('"draft"', '"achieved"'), '/annualGoals/0/status'],
    [text.replace('"園芸"', '"  "'), '/visions/0/title'],
    [text.replace('"revision":1', '"revision":1e999'), '/revision'],
    [text.replace('"format":', '"other":1,"format":'), '/other'],
    ['['.repeat(33) + ']'.repeat(33), '32'],
  ])
    await expect(parsePlan(Buffer.from(s))).rejects.toThrow(where)
  await expect(parsePlan(Uint8Array.of(0xff))).rejects.toThrow('UTF-8')
  await expect(parsePlan(new Uint8Array(5242881))).rejects.toThrow('5MB')
})
it('I09 同一計画の両端末同時取込・内容差は競合', async () => {
  const base = fresh(),
    a = await input(),
    root = crypto.randomUUID()
  const versions = track(undefined, base, {}, root, 1)
  async function receive(choices: Decisions = settings) {
    const data = await previewPlan(a, base, ctx, choices).finish()
    stableIds(data, base, ctx.workspace)
    return readPacket({
      protocol: 1,
      workspace: ctx.workspace,
      data,
      versions: track(base, data, versions, crypto.randomUUID(), 2),
    })
  }
  const l = await receive(),
    r = await receive()
  const m = merge(l, r, root, 3)
  expect(m.conflicts).toEqual([])
  expect(m.packet?.data.goals).toHaveLength(1)
  expect(m.packet?.data.bindings).toHaveLength(l.data.bindings.length)
  expect(m.packet?.data.planImports).toHaveLength(1)
  const other = await receive({
    ...settings,
    'goals:g1': { fields: { title: { action: 'edit', value: '別案' } } },
  })
  expect(merge(l, other, root, 4).conflicts.some((c) => c.table === 'goals')).toBe(true)
})
it('別端末で先に取り込んだExcelとJSONは明示選択で統合し削除印を送る', async () => {
  const base = fresh(),
    device = crypto.randomUUID(),
    peer = crypto.randomUUID()
  const original = track(undefined, base, {}, device, 1)
  const excel = structuredClone(base),
    f = new FormData()
  f.set('mode7', 'new')
  f.set('draft7', 'on')
  applyExcel(
    excel,
    {
      filename: 'garden.xlsx',
      hash: 'a'.repeat(64),
      baseYear: 2027,
      age: 20,
      rows: [
        {
          row: 7,
          category: '仕事',
          hint: '園芸',
          values: {
            current: '別端末の編集',
            ideal: '美しい庭',
            reason: '景色',
            success: '花を見る',
            '2027': '花を植える',
          },
          cells: ['E7'],
        },
      ],
      warnings: [],
    },
    f,
  )
  stableIds(excel, base, ctx.workspace)
  const json = await previewPlan(await input(), base, ctx, settings).finish()
  const left = readPacket({
    protocol: 1,
    workspace: ctx.workspace,
    data: excel,
    versions: track(base, excel, original, device, 2),
  })
  const right = readPacket({
    protocol: 1,
    workspace: ctx.workspace,
    data: json,
    versions: track(base, json, original, peer, 2),
  })
  const first = merge(left, right, device, 3)
  expect(first.packet).toBeNull()
  const conflict = first.conflicts[0]
  expect(conflict.imports?.drafts).toHaveLength(2)
  const both = merge(left, right, device, 3, { [conflict.id]: 'separate' }).packet!
  expect(merge(right, both, peer, 4).packet?.data.visions).toHaveLength(2)
  const joined = merge(left, right, device, 3, { [conflict.id]: 'drafts' }).packet!
  expect(joined.data.visions).toHaveLength(1)
  expect(joined.data.goals).toHaveLength(1)
  expect(joined.data.goals[0].notes).toContain('花を植える')
  expect(joined.data.visions[0].current).toContain('別端末の編集')
  expect(joined.data.imports[0].rows[0].visionId).toBe(json.visions[0].id)
  expect(joined.data.imports[0].rows[0].draftId).toBe(json.goals[0].id)
  for (const r of [excel.visions[0], excel.milestones[0], excel.goals[0]])
    expect(joined.versions[r.id].deletedAt).toBeTruthy()
  expect(merge(right, joined, peer, 4).packet?.data).toEqual(joined.data)
})
it('評価の差分は保留し、全未評価を除外。再取込で見送り済みの候補を復活させない', async () => {
  const initial = await previewPlan(await input(), fresh(), ctx, settings).finish()
  initial.proposals[0].status = 'dismissed'
  const b = sample()
  b.revision++
  b.confidenceAssessments[0].scores.self_acceptance = 5
  b.confidenceAssessments[1].scores = {
    self_acceptance: null,
    composure: null,
    accept_strengths: null,
    self_expression: null,
    resilience: null,
  }
  b.annualGoals = []
  b.quotaDrafts = []
  const updated = await parsePlan(planFile(b).buffer)
  const p = previewPlan(updated, initial, ctx)
  expect(p.warnings).toHaveLength(1)
  expect(p.rows.find((r) => r.key === 'confidence:start')?.state).toBe('競合')
  const d = await p.finish()
  expect(d.confidence).toEqual(initial.confidence)
  expect(d.goals).toEqual(initial.goals)
  expect(d.proposals[0].status).toBe('dismissed')
})
it('参照や選択の不整合と検証後の改変は確定しない', async () => {
  const a = await input()
  const base = fresh()
  const invalid = previewPlan(a, base, ctx, {
    'criteria:c1': { fields: { type: { action: 'edit', value: '数値' } } },
  })
  await expect(invalid.finish()).rejects.toThrow('数値基準')
  const changed = previewPlan(a, base, ctx)
  a.bundle.revision++
  await expect(changed.finish()).rejects.toThrow('再選択')
  expect(base.planImports).toHaveLength(0)
  expect(base.criteria).toHaveLength(0)
})
