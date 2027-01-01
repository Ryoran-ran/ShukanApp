import { DB } from '../domain/model'
import { categoryName, normalize } from '../domain/portable/matching'
import type { Choice, Conflict, Versions } from './replica'

type Vision = DB['visions'][number]
type Goal = DB['goals'][number]
type Match = { excel: Vision; json: Vision; draft?: Goal; goal?: Goal }
function combine(first: string, second: string) {
  if (!first) return second
  if (!second || first === second) return first
  return first + '\n' + second
}
// Only propose unambiguous pairs created independently. An explicit "keep both"
// survives subsequent syncs because both ids are then known by one replica.
export function importPairs(d: DB, left: Versions, right: Versions) {
  const visions = new Map(d.visions.map((v) => [v.id, v]))
  const matches = new Map<string, Match>()
  for (const binding of d.bindings) {
    if (binding.entity !== 'visions' || !binding.refs.excelRow) continue
    const json = visions.get(binding.localId)
    if (!json || json.archivedAt || (left[json.id] && right[json.id])) continue
    const category = d.categories.find((c) => c.id === json.categoryId)
    if (!category) continue
    for (const batch of d.imports)
      for (const r of batch.rows) {
        if (
          r.row !== binding.refs.excelRow ||
          normalize(r.hint) !== normalize(String(binding.source.title)) ||
          categoryName(r.category) !== categoryName(String(binding.refs.excelCategory ?? category.name))
        )
          continue
        const excel = visions.get(r.visionId)
        if (
          !excel ||
          excel.archivedAt ||
          excel.categoryId !== json.categoryId ||
          (left[excel.id] && left[json.id]) ||
          (right[excel.id] && right[json.id])
        )
          continue
        // Never reassign another portable source implicitly.
        if (d.bindings.some((b) => b.entity === 'visions' && b.localId === excel.id)) continue
        const draft = d.goals.find(
          (g) =>
            g.id === r.draftId &&
            g.status === 'draft' &&
            !g.due &&
            !g.priority &&
            g.visionId === excel.id &&
            g.milestoneId,
        )
        const candidates = draft
          ? d.goals.filter(
              (g) =>
                g.visionId === json.id &&
                g.year === draft.year &&
                g.status === 'draft' &&
                d.goalLinks.some(
                  (l) =>
                    l.goalId === g.id &&
                    d.milestones.some(
                      (m) => l.milestoneId === m.id && m.visionId === json.id && m.year === draft.year,
                    ),
                ),
            )
          : []
        const goal =
          candidates.length === 1 &&
          draft &&
          !d.criteria.some((c) => c.goalId === draft.id) &&
          !d.goalLinks.some((l) => l.goalId === draft.id) &&
          !d.bindings.some((b) => b.localId === draft.id) &&
          !d.versions.some((v) => v.goalId === draft.id) &&
          !d.proposals.some((p) => p.payload.kind === 'quota_draft' && p.payload.goalId === draft.id) &&
          ![...d.annual, ...d.quarterly].some((a) => a.entries.some((e) => e.goalId === draft.id))
            ? candidates[0]
            : undefined
        matches.set('import:' + excel.id + ':' + json.id, { excel, json, draft, goal })
      }
  }
  return matches
}
export function resolveImports(d: DB, pairs: ReturnType<typeof importPairs>, choices: Choice) {
  const conflicts: Conflict[] = []
  const timestamp = new Date().toISOString()
  const used = new Set<string>()
  for (const [id, { json, excel, draft, goal }] of pairs) {
    const safe =
      [...pairs.values()].filter((p) => p.excel.id === excel.id || p.json.id === json.id).length === 1
    const describe = (v: Vision) =>
      [
        v.title,
        v.current,
        v.ideal,
        v.reason,
        v.success,
        ...d.milestones.filter((m) => m.visionId === v.id).map((m) => m.year + '年 ' + m.description),
      ]
        .filter(Boolean)
        .join('\n')
    if (choices[id] === 'separate') continue
    if (
      !safe ||
      !['combine', 'drafts'].includes(choices[id]) ||
      used.has(json.id) ||
      used.has(excel.id)
    ) {
      conflicts.push({
        id,
        table: 'visions',
        imports: {
          excel: describe(excel),
          json: describe(json),
          safe,
          drafts: goal && draft ? [draft.title, goal.title] : undefined,
        },
      })
      continue
    }
    used.add(json.id)
    used.add(excel.id)
    for (const k of ['title', 'current', 'ideal', 'reason', 'success'] as const)
      json[k] = combine(json[k], excel[k])
    json.updatedAt = timestamp
    d.visions = d.visions.filter((v) => v !== excel)
    const moved = new Map<string, string>()
    for (const m of d.milestones.filter((m) => m.visionId === excel.id)) {
      const other = d.milestones.find((x) => x.visionId === json.id && x.year === m.year)
      if (other) {
        other.description = combine(other.description, m.description)
        other.control ??= m.control
        other.updatedAt = timestamp
        moved.set(m.id, other.id)
      } else {
        m.visionId = json.id
        m.updatedAt = timestamp
      }
    }
    d.milestones = d.milestones.filter((m) => !moved.has(m.id))
    for (const g of d.goals)
      if (g.visionId === excel.id) {
        g.visionId = json.id
        if (g.milestoneId) g.milestoneId = moved.get(g.milestoneId) ?? g.milestoneId
        g.updatedAt = timestamp
      }
    for (const l of d.goalLinks)
      if (moved.has(l.milestoneId)) {
        l.milestoneId = moved.get(l.milestoneId)!
        l.updatedAt = timestamp
      }
    for (const b of d.bindings)
      if (moved.has(b.localId)) {
        b.localId = moved.get(b.localId)!
        b.updatedAt = timestamp
      }
    const mergeDraft = choices[id] === 'drafts' && draft && goal
    if (mergeDraft && draft && goal) {
      goal.reason = combine(goal.reason, draft.reason)
      goal.notes = combine(
        goal.notes,
        combine(draft.title === goal.title ? '' : draft.title, draft.notes),
      )
      goal.updatedAt = timestamp
      d.goals = d.goals.filter((g) => g !== draft)
    }
    for (const batch of d.imports)
      for (const r of batch.rows) {
        if (r.visionId === excel.id) {
          r.visionId = json.id
          batch.updatedAt = timestamp
        }
        if (mergeDraft && r.draftId === draft?.id) {
          r.draftId = goal.id
          batch.updatedAt = timestamp
        }
      }
  }
  return conflicts
}
