import { useState } from 'react'
import { Copy, Pencil, ArrowRight } from 'lucide-react'
import { add, pad, yearOf } from '../domain/dates'
import {
  DB,
  Goal,
  Scores,
  Version,
  assessments,
  blockers,
  byId,
  items,
  keys,
  proposals,
  put,
  stamp,
} from '../domain/model'
import {
  actual,
  activeCriteria,
  copyGoal,
  describe,
  forMonth,
  latest,
  stats,
  summary,
} from '../domain/rules'
import { Area, Close, Field, Form, Modal, Select, WeekPicker, Year, useApp, val, num } from './shared'
import { EvidenceList, GoalEditor } from './goals'
import { QuotaEditor, QuotaList } from './week'

const tabs = { weekly: '週次', monthly: '月次', quarterly: '四半期', annual: '年次' }
export function Reviews({ kind = 'weekly' }: { kind?: string }) {
  const { today, go } = useApp()
  const [year, set] = useState(yearOf(today))
  const [month, change] = useState(Number(today.slice(5, 7)))
  const quarter = Math.ceil(month / 3)
  return (
    <>
      <header>
        <h1>振り返り</h1>
      </header>
      <div className="tabs">
        {Object.entries(tabs).map(([id, name]) => (
          <button aria-pressed={kind === id} key={id} onClick={() => go('review/' + id)}>
            {name}
          </button>
        ))}
      </div>
      <div className="row filters">
        {kind === 'weekly' ? (
          <WeekPicker review />
        ) : (
          <>
            <Year year={year} set={set} />
            {kind === 'monthly' && (
              <select aria-label="対象月" value={month} onChange={(e) => change(+e.target.value)}>
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}月
                  </option>
                ))}
              </select>
            )}
            {kind === 'quarterly' && (
              <select aria-label="四半期" value={quarter} onChange={(e) => change(+e.target.value * 3)}>
                {[1, 2, 3, 4].map((q) => (
                  <option value={q} key={q}>
                    {q * 3 - 2}〜{q * 3}月
                  </option>
                ))}
              </select>
            )}
          </>
        )}
      </div>
      <div key={kind + year + month}>
        {kind === 'weekly' ? (
          <Weekly />
        ) : kind === 'monthly' ? (
          <Monthly year={year} month={year + '-' + pad(month)} />
        ) : (
          <LongReview year={year} quarter={kind === 'annual' ? 0 : quarter} />
        )}
      </div>
    </>
  )
}
function Checks({
  name,
  label,
  options,
  values,
}: {
  name: string
  label: string
  options: string[]
  values?: string[]
}) {
  return (
    <fieldset>
      <legend>{label}</legend>
      <div className="inline">
        {options.map((o) => (
          <label className="check" key={o}>
            <input type="checkbox" name={name} value={o} defaultChecked={values?.includes(o)} />
            {o}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
function Weekly() {
  const { week, d, now, save, go } = useApp()
  const r = d.weekly.find((w) => w.week === week)
  const { plans, total, done, excluded } = stats(d, week)
  const [v, set] = useState<Version>()
  if (week > now)
    return (
      <div className="panel">
        未来の週は予定の確認のみできます。 <button onClick={() => go('week/' + week)}>予定を見る</button>
      </div>
    )
  return (
    <div className="stack">
      <section className="panel stack">
        <div className="row">
          <h2>{total ? '達成 ' + done + ' / ' + total + ' 件' : 'この週のノルマはありません'}</h2>
          <small>対象外 {excluded} 件</small>
        </div>
        {plans.map((p) => (
          <div className="row divider" key={p.id}>
            <strong>{p.title}</strong>
            <span>
              {p.excludedAt && '対象外　'}
              {actual(d, p)} / {p.target} {p.unit}
            </span>
          </div>
        ))}
        <button className="plain" onClick={() => go('week/' + week)}>
          週の記録を開く <ArrowRight />
        </button>
      </section>
      <section className="panel">
        <Form
          label="週次レビューを保存"
          submit={(f) =>
            save((db) =>
              put(db.weekly, {
                ...stamp(r),
                week,
                good: val(f, 'good'),
                blockers: f.getAll('blockers').map(String),
                blockerNote: val(f, 'note'),
                improvements: val(f, 'next'),
                proposals: f.getAll('proposal').map(String),
              }),
            )
          }
        >
          <Area name="good" label="できたこと・良かったこと" value={r?.good} />
          <Checks name="blockers" label="実行しにくかった理由" options={blockers} values={r?.blockers} />
          <Area name="note" label="理由の補足" value={r?.blockerNote} />
          <Area name="next" label="次週に変えたい環境・方法" value={r?.improvements} />
          <Checks
            name="proposal"
            label="次週のノルマの変更案"
            options={proposals}
            values={r?.proposals}
          />
          <small>保存してもノルマは変わりません。変更は下の「改訂」から確認できます。</small>
        </Form>
      </section>
      <section className="panel stack">
        <h2>来週からのノルマを見直す</h2>
        <small>適用開始週　{add(now, 7)}（月）</small>
        <QuotaList versions={latest(d)} edit={set} />
        <button onClick={() => go('goals')}>年間目標を開く</button>
      </section>
      {v && (
        <QuotaEditor
          version={v}
          goal={byId(d.goals, v.goalId)}
          start={now}
          close={() => set(undefined)}
        />
      )}
    </div>
  )
}

const colors = ['#238169', '#4774c6', '#bb6519', '#8a5cb4', '#c64d74']
const levels = {
  '': '未評価',
  1: '1　まだ難しい',
  2: '2　時々できる',
  3: '3　半分くらいできる',
  4: '4　概ねできる',
  5: '5　自然にできる',
}
function readScores(f: FormData) {
  return Object.fromEntries(keys.map((k) => [k, num(f, k) || null])) as Scores
}
function Assessment({
  period,
  kind,
  close,
}: { period: string; kind: 'monthly' | 'baseline' | 'target' } & Close) {
  const { d, save } = useApp()
  const year = yearOf(period)
  const r = d.confidence.find((c) => c.period === period),
    target = d.targets.find((t) => t.year === year)
  const isTarget = kind === 'target'
  const scores = isTarget ? target?.scores : r?.scores
  return (
    <Modal
      title={
        isTarget
          ? year + '年末の目標値'
          : period + ' ' + (kind === 'baseline' ? '年初の初期値' : '自信の自己評価')
      }
      close={close}
    >
      <Form
        close={close}
        label={isTarget ? '目標値を確定' : '保存する'}
        submit={async (f) => {
          if (
            await save((db) => {
              const scores = readScores(f)
              if (isTarget) put(db.targets, { ...stamp(target), year, scores })
              else
                put(db.confidence, {
                  ...r,
                  ...stamp(r),
                  note: val(f, 'assessmentNote'),
                  period,
                  kind,
                  scores,
                  reasons: Object.fromEntries(
                    keys.map((k) => [k, val(f, k + 'Note')]),
                  ) as DB['confidence'][number]['reasons'],
                })
            })
          )
            close()
        }}
      >
        <small>
          診断や人格の採点ではありません。点数が下がっても、具体的な状況や変化に目を向けましょう。
        </small>
        {keys.map((k) => (
          <div key={k} className="inset stack">
            <strong>{items[k][0]}</strong>
            <small>{items[k][1]}</small>
            <Select
              label={items[k][0] + 'の段階'}
              name={k}
              options={Object.fromEntries(Object.entries(levels).map(([v, text]) => [v || '0', text]))}
              value={String(scores?.[k] ?? 0)}
            />
            {!isTarget && <Field name={k + 'Note'} label="出来事・理由" defaultValue={r?.reasons[k]} />}
          </div>
        ))}
        {!isTarget && <Area label="自己評価のメモ" name="assessmentNote" value={r?.note} />}
      </Form>
    </Modal>
  )
}
function Chart({ year }: { year: number }) {
  const { d } = useApp()
  const [focus, filter] = useState('')
  const points = Array.from({ length: 13 }, (_, i) =>
    d.confidence.find((c) => c.period === (i ? year + '-' + pad(i) : year + '-01-01')),
  )
  const x = (i: number) => 36 + i * 42,
    y = (value: number) => 178 - (value - 1) * 39
  return (
    <div>
      <svg
        viewBox="0 0 566 216"
        role="img"
        aria-label="自信の自己評価の推移。縦軸は1から5、横軸は年初から12月"
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <g key={n}>
            <text x="6" y={y(n) + 5}>
              {n}
            </text>
            <path d={'M28 ' + y(n) + 'H552'} stroke="#dfe9e5" />
          </g>
        ))}
        {points.map((_, i) => (
          <text key={i} x={x(i)} y="207" textAnchor="middle">
            {i ? i + '月' : '年初'}
          </text>
        ))}
        {keys.map((k, j) =>
          focus && focus !== k ? null : (
            <g key={k} fill={colors[j]} stroke={colors[j]}>
              {points.map((p, i) => {
                const n = p?.scores[k],
                  prev = points[i - 1]?.scores[k]
                if (!n) return null
                const offset = focus ? 0 : (j - 2) * 3
                return (
                  <g key={i}>
                    {prev && (
                      <line
                        x1={x(i - 1) + offset}
                        y1={y(prev)}
                        x2={x(i) + offset}
                        y2={y(n)}
                        strokeWidth={2}
                      />
                    )}
                    <circle cx={x(i) + offset} cy={y(n)} r={3}>
                      <title>
                        {items[k][0]} {n}
                      </title>
                    </circle>
                  </g>
                )
              })}
            </g>
          ),
        )}
      </svg>
      <div className="inline legend">
        {keys.map((k, j) => (
          <button
            key={k}
            aria-pressed={focus === k}
            type="button"
            onClick={() => filter(focus === k ? '' : k)}
          >
            <i style={{ background: colors[j] }} />
            {items[k][0]}
          </button>
        ))}
      </div>
    </div>
  )
}
function Monthly({ year, month }: { year: number; month: string }) {
  const { d, save, today } = useApp()
  const [baseline, setBaseline] = useState('')
  const [kind, edit] = useState<'baseline' | 'monthly' | 'target'>()
  const r = d.monthly.find((m) => m.month === month)
  const logs = forMonth(d, month)
  const categories = d.categories.filter(
    (c) => !c.archivedAt || r?.entries.some((e) => e.categoryId === c.id),
  )
  const goals = d.goals
    .filter((g) => g.status !== 'draft')
    .filter(
      (g) =>
        g.year === year ||
        logs.some((l) => byId(d.plans, l.planId).goalId === g.id) ||
        d.criteria.some(
          (c) =>
            c.goalId === g.id &&
            d.evidence.some((e) => e.criterionId === c.id && e.date.startsWith(month)),
        ),
    )
  const future = month > today.slice(0, 7)
  return (
    <div className="stack">
      <section className="panel stack">
        <h2>{Number(month.slice(5))}月の行動と達成基準</h2>
        <small>実行日で集計した記録　{logs.length} 件</small>
        {goals.map((g) => (
          <details key={g.id}>
            <summary>{g.title}</summary>
            {d.criteria
              .filter((c) => c.goalId === g.id)
              .map((c) => (
                <div key={c.id}>
                  <p>
                    {c.archivedAt ? '旧基準　' : ''}
                    {describe(c)}
                  </p>
                  <EvidenceList c={c} month={month} />
                </div>
              ))}
            {logs.map((l) => {
              const p = byId(d.plans, l.planId)
              return (
                p.goalId === g.id && (
                  <p key={l.id} className="note">
                    {l.performedOn}　{p.title}　{l.amount}
                    {p.unit} {l.note}
                  </p>
                )
              )
            })}
          </details>
        ))}
      </section>
      <section className="panel stack">
        <h2>自信の変化</h2>
        <small>自己評価は変化を振り返るためのものです。個人の価値を測るものではありません。</small>
        <Chart year={year} />
        {d.confidence
          .filter(
            (c) =>
              c.kind === 'baseline' && c.period.startsWith(year + '-') && c.period !== year + '-01-01',
          )
          .map((c) => (
            <div key={c.id} className="divider">
              <div className="row">
                <strong>{c.period} の初期評価</strong>
                <button
                  onClick={() => {
                    setBaseline(c.period)
                    edit('baseline')
                  }}
                  disabled={c.period > today}
                >
                  編集
                </button>
              </div>
              <p>{summary(c.scores)}</p>
              <p>{c.note}</p>
            </div>
          ))}
        {(['baseline', 'monthly', 'target'] as const).map((k) => {
          const c = d.confidence.find((c) => c.period === (k === 'monthly' ? month : year + '-01-01'))
          const scores = k === 'target' ? d.targets.find((t) => t.year === year)?.scores : c?.scores
          return (
            <div key={k} className="divider">
              <div className="row">
                <strong>
                  {k === 'target' ? '年末目標値' : k === 'baseline' ? '年初の初期値' : month + ' の評価'}
                </strong>
                <button
                  disabled={k === 'monthly' ? future : k === 'baseline' && year > yearOf(today)}
                  onClick={() => {
                    setBaseline('')
                    edit(k)
                  }}
                >
                  <Pencil />
                  {scores ? '編集' : '入力'}
                </button>
              </div>
              {scores && (
                <>
                  <p>{summary(scores)}</p>
                  {k !== 'target' && c?.note && <p>{c.note}</p>}
                  <div className="inline">
                    {keys.map((i) => (
                      <small key={i}>
                        {items[i][0]} {scores[i] ?? '—'}
                      </small>
                    ))}
                  </div>
                </>
              )}
            </div>
          )
        })}
      </section>
      {!future && (
        <section className="panel">
          <Form
            label="月次レビューを保存"
            submit={(f) =>
              save((db) =>
                put(db.monthly, {
                  ...stamp(r),
                  month,
                  notes: val(f, 'notes'),
                  entries: categories
                    .map(({ id }) => ({
                      categoryId: id,
                      change: val(f, id + 'change'),
                      evidence: val(f, id + 'evidence'),
                      status: val(
                        f,
                        id + 'status',
                      ) as DB['monthly'][number]['entries'][number]['status'],
                      next: val(f, id + 'next'),
                    }))
                    .filter((e) => e.change || e.evidence || e.status || e.next),
                }),
              )
            }
          >
            <h2>分野ごとの変化</h2>
            {categories.map((c) => {
              const e = r?.entries.find((e) => e.categoryId === c.id)
              return (
                <details key={c.id}>
                  <summary>
                    {c.name}　<small>{e?.status}</small>
                  </summary>
                  <div className="stack">
                    <Area name={c.id + 'change'} label="変化" value={e?.change} />
                    <Area name={c.id + 'evidence'} label="具体的な事例" value={e?.evidence} />
                    <Select
                      name={c.id + 'status'}
                      label="評価"
                      options={{ '': '未評価', 継続: '継続', 改善: '改善', 不明: '不明' }}
                      value={e?.status}
                    />
                    <Area name={c.id + 'next'} label="次月への工夫" value={e?.next} />
                  </div>
                </details>
              )
            })}
            <Area name="notes" label="今月の所感" value={r?.notes} />
          </Form>
        </section>
      )}
      {kind && (
        <Assessment
          period={kind === 'monthly' ? month : baseline || year + '-01-01'}
          kind={kind}
          close={() => edit(undefined)}
        />
      )}
    </div>
  )
}

function Past({ year, quarter }: { year: number; quarter: number }) {
  const { d } = useApp()
  const first = year + '-' + pad(quarter * 3 - 2),
    last = year + '-' + pad(quarter * 3)
  const reviews = [
    ...d.weekly
      .filter((w) => add(w.week, 6).slice(0, 7) >= first && w.week.slice(0, 7) <= last)
      .map((w) => ({
        date: w.week,
        label: w.week + ' 週次',
        lines: [w.good, ...w.blockers, w.blockerNote, w.improvements, ...w.proposals],
      })),
    ...d.monthly
      .filter((m) => m.month >= first && m.month <= last)
      .map((m) => ({
        date: m.month + '-31',
        label: m.month + ' 月次',
        lines: [
          m.notes,
          ...m.entries.map((e) =>
            [byId(d.categories, e.categoryId).name, e.status, e.change, e.evidence, e.next].join('　'),
          ),
        ],
      })),
    ...d.confidence
      .filter((c) => c.kind === 'monthly' && c.period >= first && c.period <= last)
      .map((c) => ({
        date: c.period + '-31',
        label: c.period + ' 自己評価',
        lines: keys.map((k) => items[k][0] + ' ' + (c.scores[k] ?? '—') + ' ' + c.reasons[k]),
      })),
  ].sort((a, b) => a.date.localeCompare(b.date))
  return (
    <section className="panel stack">
      <h2>3か月の振り返り</h2>
      {!reviews.length && <small>週次・月次の記録はまだありません。</small>}
      {reviews.map((r) => (
        <details key={r.label}>
          <summary>{r.label}</summary>
          {r.lines.filter(Boolean).map((l, i) => (
            <p key={i}>{l}</p>
          ))}
        </details>
      ))}
    </section>
  )
}
function LongReview({ year, quarter }: { year: number; quarter: number }) {
  const { d, save, now, go, today } = useApp()
  const [goal, edit] = useState<Goal>(),
    [v, change] = useState<Version>()
  const q = d.quarterly.find((q) => q.year === year && q.quarter === quarter),
    a = d.annual.find((a) => a.year === year)
  const goals = d.goals.filter((g) => g.status !== 'draft').filter((g) => g.year === year)
  function submit(f: FormData) {
    const notes = val(f, 'notes')
    return save((db) => {
      const snapshot = (g: Goal) => ({
        goalId: g.id,
        goalTitle: g.title,
        criteria: activeCriteria(db, g).map(describe),
      })
      if (quarter)
        put(db.quarterly, {
          ...stamp(q),
          year,
          quarter,
          notes,
          entries: goals.map((g) => ({
            ...(q?.entries.find((e) => e.goalId === g.id) ?? snapshot(g)),
            impact: val(f, g.id + 'impact'),
            changes: val(f, g.id + 'changes'),
          })),
        })
      else
        put(db.annual, {
          ...stamp(a),
          year,
          notes,
          entries: goals.map((g) => ({
            ...(a?.entries.find((e) => e.goalId === g.id) ?? snapshot(g)),
            assessment: val(f, g.id + 'assessment'),
            result: val(f, g.id + 'result'),
            actions: val(f, g.id + 'actions'),
            learning: val(f, g.id + 'learning'),
            wishes: val(f, g.id + 'wishes'),
          })),
        })
    })
  }
  return (
    <div className="stack">
      {quarter > 0 && <Past year={year} quarter={quarter} />}
      {year < yearOf(today) ||
      (year === yearOf(today) && quarter <= Math.ceil(Number(today.slice(5, 7)) / 3)) ? (
        <Form submit={submit} label={(quarter ? '四半期' : '年次') + 'レビューを保存'}>
          {goals.map((g) => {
            const previous = q?.entries.find((e) => e.goalId === g.id),
              entry = a?.entries.find((e) => e.goalId === g.id),
              old = quarter ? previous : entry
            return (
              <section key={g.id} className="panel stack">
                <h2>{old?.goalTitle ?? g.title}</h2>
                {(old?.criteria ?? activeCriteria(d, g).map(describe)).map((s, i) => (
                  <small key={i}>{s}</small>
                ))}
                {quarter ? (
                  <>
                    <Area
                      name={g.id + 'impact'}
                      label="行動は理想に近づく助けになったか"
                      value={previous?.impact}
                    />
                    <Area name={g.id + 'changes'} label="次に何を変えるか" value={previous?.changes} />
                  </>
                ) : (
                  <>
                    <Select
                      label="年末の評価"
                      name={g.id + 'assessment'}
                      options={assessments}
                      value={entry?.assessment}
                    />
                    <Area name={g.id + 'result'} label="結果と根拠" value={entry?.result} />
                    <Area name={g.id + 'actions'} label="自分が起こした行動" value={entry?.actions} />
                    <Area name={g.id + 'learning'} label="学び" value={entry?.learning} />
                    <Area name={g.id + 'wishes'} label="翌年への希望" value={entry?.wishes} />
                  </>
                )}
              </section>
            )
          })}
          <div className="panel">
            <Area label="全体の所感" name="notes" value={quarter ? q?.notes : a?.notes} />
          </div>
        </Form>
      ) : (
        <p>まだ対象期間ではありません。</p>
      )}
      <section className="panel stack">
        <h2>{quarter ? '目的・基準・ノルマの見直し' : '翌年の目標を準備'}</h2>
        {goals.map((g) => (
          <div key={g.id} className="stack divider">
            <div className="row">
              <strong>{g.title}</strong>
              {quarter ? (
                <button onClick={() => edit(g)}>目標を編集</button>
              ) : (
                <button
                  onClick={async () => {
                    if (
                      confirm(
                        '「' +
                          g.title +
                          '」を翌年にコピーしますか？ 実績・評価・期限・週間ノルマは引き継ぎません。未保存の所感は移動前に保存してください。',
                      ) &&
                      (await save((db) => copyGoal(db, g)))
                    )
                      go('goals/' + (year + 1))
                  }}
                >
                  <Copy />
                  翌年へコピー
                </button>
              )}
            </div>
            {!!quarter && (
              <QuotaList versions={latest(d).filter((v) => v.goalId === g.id)} edit={change} />
            )}
          </div>
        ))}
        <button onClick={() => go('goals/' + year)}>年間目標を開く</button>
      </section>
      {goal && <GoalEditor year={year} goal={goal} close={() => edit(undefined)} />}
      {v && (
        <QuotaEditor
          goal={byId(d.goals, v.goalId)}
          version={v}
          close={() => change(undefined)}
          start={now}
        />
      )}
    </div>
  )
}
