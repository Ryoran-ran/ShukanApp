// Verify locally in memory. Never print the submitted text or touch browser storage.
import { readFile } from 'node:fs/promises'
import { build } from 'esbuild'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
await build({
  stdin: {
    contents:
      "export {parsePlan} from './src/domain/portable/parse';export {previewPlan} from './src/domain/portable/plan';export {fresh} from './src/domain/model';export {summary} from './src/domain/rules';export {stableIds,track,readPacket} from './src/sync/replica'",
    resolveDir: process.cwd(),
  },
  platform: 'node',
  bundle: true,
  outfile: '.server/verify-plan.cjs',
})
const { parsePlan, previewPlan, fresh, summary, stableIds, track, readPacket } = (
  await import(pathToFileURL('.server/verify-plan.cjs'))
).default
try {
  const input = await parsePlan(await readFile(process.argv[2]))
  const original = fresh(),
    workspace = randomUUID(),
    device = randomUUID()
  const choices = {
    'settings:settings': { fields: { age: { action: 'take' }, baseYear: { action: 'take' } } },
  }
  const ctx = { workspace, versions: {} }
  const preview = previewPlan(input, original, ctx, choices)
  const d = await preview.finish()
  stableIds(d, original, workspace)
  const versions = track(undefined, d, {}, device, 1)
  readPacket({ protocol: 1, workspace, data: d, versions })
  const again = previewPlan(input, d, { workspace, versions })
  console.log({
    categories: d.categories.length,
    visions: d.visions.length,
    milestones: d.milestones.length,
    goals: d.goals.length,
    draft: d.goals.filter((g) => g.status === 'draft').length,
    criteria: d.criteria.length,
    links: d.goalLinks.length,
    themes: d.themes.length,
    baseline: d.confidence.filter((c) => c.kind === 'baseline').length,
    targets: d.targets.length,
    quotas: d.quotas.length,
    logs: d.logs.length,
    proposals: d.proposals.length,
    pending: preview.pending,
    repeatBlocked: again.complete && !again.canApply,
    averageAvailable: d.confidence.every((c) => summary(c.scores).startsWith('平均')),
  })
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
