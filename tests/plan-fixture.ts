import type { Bundle } from '../src/domain/portable/parse'
export function sample(): Bundle {
  const scores = {
    self_acceptance: 3,
    composure: 4,
    accept_strengths: null,
    self_expression: 2,
    resilience: 3,
  }
  const evidenceByItem = {
    self_acceptance: null,
    composure: null,
    accept_strengths: null,
    self_expression: null,
    resilience: null,
  }
  return {
    format: 'life-map-import',
    schemaVersion: 1,
    bundleId: 'test-garden',
    revision: 1,
    settings: {
      baseYear: 2027,
      targetYear: 2037,
      baseAgeAtJan1: 20,
      timezone: 'Asia/Tokyo',
      locale: 'ja-JP',
    },
    annualThemes: [{ year: 2027, theme: '緑を増やす', statement: '窓辺の庭' }],
    categories: [
      { key: 'work', name: '仕事', sortOrder: 1 },
      { key: 'mind', name: '心・価値観', sortOrder: 2 },
    ],
    visions: [
      {
        key: 'v1',
        categoryKey: 'work',
        title: '園芸',
        currentState: '小さな庭',
        idealState: '美しい庭',
        idealSource: 'excel',
        reason: '景色',
        successDescription: '花を見る',
        targetYear: 2037,
        excelRow: 7,
        excelCategory: '仕事',
      },
    ],
    milestones: [
      {
        key: 'm1',
        visionKey: 'v1',
        year: 2027,
        description: '花を植える',
        excelCell: 'E7',
        controllability: 'action',
      },
    ],
    annualGoals: [
      {
        key: 'g1',
        categoryKey: 'work',
        visionKey: 'v1',
        year: 2027,
        title: '窓辺を彩る',
        reason: null,
        reasonSource: null,
        status: 'draft',
        notes: null,
        relatedMilestoneKeys: ['m1'],
        criteria: [
          {
            key: 'c1',
            title: '花が咲いた',
            controllability: 'outcome',
            measurementType: 'binary',
            source: 'conversation',
            confidenceItem: null,
          },
        ],
      },
    ],
    confidenceAssessments: [
      {
        key: 'start',
        kind: 'baseline',
        dateOrMonth: '2027-01-01',
        scores,
        evidenceByItem,
        note: '花壇',
      },
      {
        key: 'jan',
        kind: 'monthly',
        dateOrMonth: '2027-01',
        scores: { ...scores, resilience: 5 },
        evidenceByItem,
        note: null,
      },
    ],
    confidenceTargets: [{ year: 2027, scores, requiresConfirmation: true }],
    quotaDrafts: [
      {
        key: 'q1',
        annualGoalKey: 'g1',
        title: '水やり',
        reason: null,
        measurementType: 'count',
        target: null,
        unit: '回',
        requiresConfirmation: true,
      },
    ],
  }
}
export const planFile = (b: Bundle = sample()) => ({
  name: 'garden.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify(b)),
})
