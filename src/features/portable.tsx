import { useMemo, useState } from 'react'
import { CheckCircle2, ChevronRight } from 'lucide-react'
import { DB, ensure, items, keys, measures, stamp, put, byId } from '../domain/model'
import { previewPlan, Field, PreviewRow, Decisions } from '../domain/portable/plan'
import { Input, sourceLabel } from '../domain/portable/parse'
import { useReplication } from '../sync/provider'
import { useApp, Close, Form, Modal, Select, num } from './shared'
import { QuotaEditor } from './week'

const names: Record<PreviewRow['entity'], string> = {
  settings: '設定',
  themes: '年間テーマ',
  categories: '分野',
  visions: '理想像',
  milestones: '節目',
  goals: '年間目標',
  criteria: '達成基準',
  goalLinks: '節目との関連',
  confidence: '自己評価',
  proposals: '候補',
}
const labels: Record<string, string> = {
  title: 'タイトル',
  name: '分野名',
  current: '現在の状態',
  ideal: '理想の状態',
  targetYear: '対象年',
  success: '実現の判断基準',
  reason: '理由',
  control: '分類',
  description: '内容',
  baseYear: '基準年',
  age: '年初年齢',
  timezone: 'タイムゾーン',
  theme: 'テーマ',
  statement: '目指す状態',
  notes: '補足',
  type: '測定方式',
  source: '出典',
  idealSource: '理想の出典',
  reasonSource: '理由の出典',
  unit: '単位',
  value: '目標値',
  target: '目標量',
  comparison: '比較',
  confidenceItem: '自己評価項目',
  note: 'メモ',
}
for (const k of keys) {
  labels[k] = items[k][0]
  labels['reason_' + k] = items[k][0] + 'の出来事'
}
const format = (name: string, value: Field['current']) => {
  if (value == null || value === '') return '未設定'
  if (typeof value === 'string') {
    if ((name === 'source' || name.endsWith('Source')) && Object.hasOwn(sourceLabel, value))
      return sourceLabel[value as keyof typeof sourceLabel]
    if (name === 'confidenceItem' && Object.hasOwn(items, value))
      return items[value as keyof typeof items][0]
    if (name === 'type' && Object.hasOwn(measures, value))
      return measures[value as keyof typeof measures]
  }
  return String(value)
}
type Change = Decisions[string]
function Line({
  part,
  row,
  choice,
  update,
}: {
  part: Field
  row: PreviewRow
  choice: Change
  update: (d: Change) => void
}) {
  const { name, value, diff, current, prior, localEdit } = part
  if (name.endsWith('Id')) return null
  const title = labels[name] ?? name
  const selection = choice.fields?.[name]
  const measure = row.entity === 'criteria' && name === 'type'
  const list =
    name === 'control'
      ? ['結果・希望', '状態・能力', '自分の行動']
      : measure
        ? ['定性', '二値', '数値']
        : name === 'comparison'
          ? ['以上', '以下', '等しい']
          : null
  const manual =
    list ||
    [
      'title',
      'description',
      'reason',
      'current',
      'ideal',
      'success',
      'theme',
      'statement',
      'notes',
      'note',
      'unit',
      'name',
      'value',
      'age',
      'target',
    ].includes(name) ||
    name.startsWith('reason_') ||
    keys.some((k) => k === name)
  if (
    !diff &&
    !localEdit &&
    !value &&
    value !== 0 &&
    !['reason', 'ideal', 'current', 'age', 'value', 'target', 'unit'].includes(name)
  )
    return null
  if (
    !diff &&
    ['comparison', 'value', 'unit'].includes(name) &&
    row.entity === 'criteria' &&
    row.fields.find((f) => f.name === 'type')?.value !== '数値' &&
    choice.fields?.type?.value !== '数値'
  )
    return null
  function set(option?: NonNullable<Change['fields']>[string]) {
    const fields = { ...choice.fields }
    if (option) fields[name] = option
    else delete fields[name]
    update({ ...choice, fields })
  }
  return (
    <div className={'importField' + (diff ? ' different' : '')}>
      <strong>{title}</strong>
      {diff || localEdit ? (
        <div className="triplet">
          <p>アプリ　{format(name, current)}</p>
          <p>ファイル　{format(name, value)}</p>
          {prior !== undefined && <p>前回採用した原文　{format(name, prior)}</p>}
        </div>
      ) : (
        <p>{format(name, value)}</p>
      )}
      {localEdit && <small>取込元は変更なし。アプリでの編集を保持します。</small>}
      {!part.accepted && !row.blocked && (diff || (manual && !localEdit)) && row.mode !== 'skip' && (
        <select
          aria-label={title + 'の反映方法'}
          value={selection?.action ?? ''}
          onChange={(e) => {
            const action = e.target.value as 'keep' | 'take' | 'edit'
            set(action ? { action, value } : undefined)
          }}
        >
          <option value="">{diff ? '保留する' : 'ファイルの値を使う'}</option>
          {diff && (
            <>
              <option value="keep">現在の値を保持して確認済みにする</option>
              <option value="take">ファイルの値を反映する</option>
            </>
          )}
          {manual && <option value="edit">手動で編集する</option>}
        </select>
      )}
      {selection?.action === 'edit' &&
        (list ? (
          <select
            aria-label={title + 'の編集'}
            value={String(selection.value)}
            onChange={(e) => set({ action: 'edit', value: e.target.value })}
          >
            {list.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        ) : typeof value === 'number' ||
          ['value', 'age', 'target'].includes(name) ||
          keys.some((k) => k === name) ? (
          <input
            type="number"
            step="any"
            aria-label={title + 'の編集'}
            value={selection.value ?? ''}
            onChange={(e) => set({ action: 'edit', value: e.target.value ? +e.target.value : null })}
          />
        ) : (
          <textarea
            aria-label={title + 'の編集'}
            value={selection.value ?? ''}
            onChange={(e) => set({ action: 'edit', value: e.target.value })}
          />
        ))}
    </div>
  )
}
function Entry({
  row,
  choice,
  update,
}: {
  row: PreviewRow
  choice: Change
  update: (choice: Change) => void
}) {
  const [expanded, toggle] = useState(row.entity === 'settings' && row.fields.some((f) => f.diff))
  const label =
    row.blocked ??
    (row.fields.every((f) => f.accepted)
      ? '取込済み'
      : row.mode === 'skip' && !row.duplicate
        ? 'スキップ'
        : row.state)
  return (
    <section className="previewEntry">
      <div className="row">
        <button
          type="button"
          className="plain previewTitle"
          aria-expanded={expanded}
          onClick={() => toggle(!expanded)}
        >
          <ChevronRight />
          <span>
            <small>
              {names[row.entity]}　{label}{' '}
              {row.source && sourceLabel[row.source as keyof typeof sourceLabel]}
            </small>
            <br />
            {row.label}
          </span>
        </button>
        {!row.blocked &&
          !row.fields.every((f) => f.accepted) &&
          (row.duplicate ? (
            <select
              aria-label={row.label + 'の取込方法'}
              value={row.mode}
              onChange={(e) => update({ mode: e.target.value as Change['mode'] })}
            >
              <option value="skip">保留</option>
              {!row.duplicate.includes('複数') && <option value="reuse">既存と統合</option>}
              <option value="new">別に追加</option>
            </select>
          ) : (
            <label className="check">
              <input
                type="checkbox"
                checked={row.mode !== 'skip'}
                onChange={(e) => update({ ...choice, mode: e.target.checked ? 'reuse' : 'skip' })}
              />
              対象
            </label>
          ))}
      </div>
      {row.entity === 'criteria' && (
        <p className="note">
          {row.fields.find((f) => f.name === 'control')?.value} ・{' '}
          {row.fields.find((f) => f.name === 'type')?.value}
        </p>
      )}
      {row.duplicate && <p className="note">{row.duplicate}</p>}
      {row.details && <p className="note">{row.details}</p>}
      {expanded && (
        <div>
          {row.fields.map((part) => (
            <Line key={part.name} {...{ part, row, choice, update }} />
          ))}
        </div>
      )}
    </section>
  )
}
export function PlanPreview({
  input,
  revision,
  close,
  success,
}: {
  input: Input
  revision: number
  success: (result: { year: number; added: number; changed: number; pending: number }) => void
} & Close) {
  const { s } = useReplication(),
    { d, save } = useApp()
  const [choices, set] = useState<Decisions>({}),
    [filter, show] = useState(''),
    [confirm, allow] = useState(false)
  const b = input.bundle
  const plan = useMemo(() => previewPlan(input, d, s.replica, choices), [input, choices, d, s.replica])
  const { baseYear, targetYear, baseAgeAtJan1: age } = b.settings
  const totals = [
    ['分野', b.categories.length],
    ['理想像', b.visions.length],
    ['節目', b.milestones.length],
    ['年間目標の下書き', b.annualGoals.length],
    ['達成基準', b.annualGoals.reduce((n, g) => n + g.criteria.length, 0)],
    ['自己評価', b.confidenceAssessments.length],
    ['ノルマ候補', b.quotaDrafts.length],
    ['年末目標候補', b.confidenceTargets.length],
  ]
  const groups = new Map<string, PreviewRow[]>()
  for (const row of plan.rows) {
    if (filter === 'pending' && !row.fields.some((f) => !f.accepted)) continue
    if (filter === 'diff' && !['競合', '変更候補', '重複候補'].includes(row.state)) continue
    if (filter === 'skip' && row.mode !== 'skip' && !row.blocked) continue
    if (!groups.has(row.group)) groups.set(row.group, [])
    groups.get(row.group)!.push(row)
  }
  if (plan.complete)
    return (
      <div className="inset">
        <strong>この人生計画は取込済みです。</strong>
        <p>変更はありません。未確認の候補は設定の「取込候補」で確認できます。</p>
      </div>
    )
  return (
    <Form
      close={close}
      disabled={!plan.canApply}
      label="選択した内容を取り込む"
      submit={async () => {
        ensure(revision === s.revision, 'データが変更されました。プレビューを開き直してください。')
        const data = await plan.finish(confirm)
        if (await save((db) => Object.assign(db, data), '人生計画を取り込みました'))
          success({ year: baseYear, ...plan.counts, pending: plan.pending })
      }}
    >
      <div className="planIntro">
        <small>人生計画JSON v1　改訂 {b.revision}</small>
        <h2>
          {baseYear}年{age !== null && '・' + age + '歳'} → {targetYear}年
          {age !== null && '・' + (age + 10) + '歳'}
        </h2>
        {b.annualThemes.map((t) => (
          <p key={t.year}>
            <strong>
              {t.year}年　{t.theme}
            </strong>
            　{t.statement}
          </p>
        ))}
      </div>
      {plan.resuming && <p className="inset">一部取込済みです。前回保留した項目を確認できます。</p>}
      <div className="planTotals">
        {totals.map(([label, n]) => (
          <div key={label}>
            <small>{label}</small>
            <b>{n}</b>
          </div>
        ))}
      </div>
      <small>
        新規項目は追加、既存の差分は保留が初期値です。行を開くと項目ごとに選べます。目標は下書きで、ノルマは自動で始まりません。
        {!b.confidenceTargets.length && '年末の目標点は未設定です。'}
      </small>
      {plan.warnings.map((w, i) => (
        <p className="inset" key={i}>
          {w}
        </p>
      ))}
      <select aria-label="プレビューの絞り込み" value={filter} onChange={(e) => show(e.target.value)}>
        <option value="">すべて表示</option>
        {plan.resuming && <option value="pending">前回保留した項目のみ</option>}
        <option value="diff">差分・重複候補・競合のみ</option>
        <option value="skip">スキップのみ</option>
      </select>
      {!groups.size && <p>該当する項目はありません。</p>}
      {[...groups].map(([group, rows]) => (
        <details
          key={group}
          className="previewGroup"
          open={group === '基本設定' || filter === 'diff' || group === '自信の自己評価'}
        >
          <summary>
            {group}　<small>{rows.length} 件</small>
          </summary>
          {rows.map((row) => (
            <Entry
              key={row.key}
              row={row}
              choice={choices[row.key] ?? {}}
              update={(choice) => set({ ...choices, [row.key]: choice })}
            />
          ))}
        </details>
      ))}
      {plan.reusedRevision && (
        <label className="check">
          <input type="checkbox" required checked={confirm} onChange={(e) => allow(e.target.checked)} />
          同じ改訂番号の差分を確認しました
        </label>
      )}
      <div className="inset">
        <strong>
          追加 {plan.counts.added}件　変更 {plan.counts.changed}件　既存と照合 {plan.counts.linked}件
        </strong>
        <p className="note">
          関連付けを含みます。保留中の項目 {plan.pending} 件は同じファイルから再確認できます。
        </p>
      </div>
    </Form>
  )
}
export function Proposals() {
  const { d, save, now, go } = useApp()
  const pending = d.proposals.filter((p) => p.status === 'pending')
  const [id, set] = useState('')
  const p = pending.find((p) => p.id === id)
  if (!pending.length) return null
  return (
    <section className="panel stack">
      <h2>
        <CheckCircle2 />
        取込候補　{pending.length}件
      </h2>
      {pending.map((item) => {
        const q = item.payload
        const g = q.kind === 'quota_draft' ? byId(d.goals, q.goalId) : null
        return (
          <div className="divider stack" key={item.id}>
            <strong>
              {q.kind === 'confidence_target'
                ? q.year + '年末の目標点'
                : q.title + '（' + g?.title + '）'}
            </strong>
            {q.kind === 'quota_draft' && (
              <p>
                {measures[q.type]}　{q.target ?? '未設定'}
                {q.unit}　{q.reason}
              </p>
            )}
            <div className="inline">
              {g?.status === 'draft' ? (
                <button onClick={() => go('goals/' + g.year)}>下書きを確認</button>
              ) : (
                <button
                  disabled={g?.status === 'archived' || g?.status === 'paused'}
                  onClick={() => set(item.id)}
                >
                  内容を確認
                </button>
              )}
              <button
                onClick={() => {
                  if (window.confirm('候補を見送りますか？'))
                    save((db) =>
                      Object.assign(byId(db.proposals, item.id), stamp(item), { status: 'dismissed' }),
                    )
                }}
              >
                見送る
              </button>
            </div>
          </div>
        )
      })}
      {p && p.payload.kind === 'quota_draft' && (
        <QuotaEditor
          goal={byId(d.goals, p.payload.goalId)}
          close={() => set('')}
          start={now}
          proposal={p}
        />
      )}
      {p && p.payload.kind === 'confidence_target' && (
        <Modal title="年末の目標点を確認" close={() => set('')}>
          <Form
            label="目標点を確定"
            submit={async (f) => {
              if (p.payload.kind !== 'confidence_target') return
              const year = p.payload.year,
                old = d.targets.find((t) => t.year === year)
              const scores = Object.fromEntries(
                keys.map((k) => [k, num(f, k) || null]),
              ) as DB['targets'][number]['scores']
              ensure(
                keys.some((k) => scores[k]),
                '目標点を選択してください。',
              )
              if (old && !confirm('現在の年末目標を置き換えますか？')) return
              if (
                await save((db) => {
                  put(db.targets, { ...stamp(old), year, scores })
                  Object.assign(byId(db.proposals, p.id), stamp(p), { status: 'accepted' })
                })
              )
                set('')
            }}
          >
            {keys.map((k) => (
              <Select
                key={k}
                name={k}
                label={items[k][0]}
                options={{ '0': '未設定', '1': '1', '2': '2', '3': '3', '4': '4', '5': '5' }}
                value={String(p.payload.kind === 'confidence_target' ? (p.payload.scores[k] ?? 0) : 0)}
              />
            ))}
          </Form>
        </Modal>
      )}
    </section>
  )
}
