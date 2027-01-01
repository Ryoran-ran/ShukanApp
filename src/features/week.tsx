import { useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  Check,
  History,
  Plus,
  Pencil,
  Pause,
  RotateCcw,
  ListChecks,
  ChartNoAxesColumn,
  CalendarDays,
} from 'lucide-react'
import { add, yearOf, monday } from '../domain/dates'
import { DB, Version, stamp, byId, Goal, Plan, Log, measures, states, ensure } from '../domain/model'
import {
  actual,
  latest,
  logAction,
  cancel,
  logsFor,
  revise,
  stats,
  status,
  validAmount,
} from '../domain/rules'
import { Area, Close, Field, Form, Modal, Select, WeekPicker, useApp, val, num } from './shared'
import { GoalEditor } from './goals'

export function QuotaList({ versions, edit }: { versions: Version[]; edit: (v: Version) => void }) {
  const { now } = useApp()
  return versions.map((v) => (
    <div key={v.id} className="row divider">
      <div>
        <strong>
          {v.title}　{v.target}
          {v.unit}
        </strong>
        <p className="note">
          {v.from} 〜 {v.through}　{v.through && v.through < now ? '終了' : states[v.state]}
        </p>
      </div>
      <button onClick={() => edit(v)}>
        <Pencil />
        改訂
      </button>
    </div>
  ))
}
export function QuotaEditor({
  goal,
  version: v,
  proposal,
  start,
  close,
}: { goal: Goal; version?: Version; proposal?: DB['proposals'][number]; start: string } & Close) {
  const { d, now, save } = useApp()
  const next = add(now, 7)
  const candidate = proposal?.payload.kind === 'quota_draft' ? proposal.payload : undefined
  const [type, set] = useState<string>(v?.type ?? candidate?.type ?? 'count')
  const unit = type === 'count' ? '回' : type === 'minutes' ? '分' : type === 'check' ? '回' : ''
  function details(x: Version) {
    return [
      x.title,
      byId(d.goals, x.goalId).title,
      x.reason,
      measures[x.type],
      x.target + x.unit,
      states[x.state],
      x.through ? '終了週 ' + x.through : '終了週なし',
    ].join(' / ')
  }
  async function submit(f: FormData) {
    const from = v ? next : val(f, 'from'),
      until = val(f, 'through')
    const version: Version = {
      ...stamp(),
      quotaId: v?.quotaId ?? crypto.randomUUID(),
      title: val(f, 'title'),
      reason: val(f, 'reason'),
      goalId: val(f, 'goalId'),
      target: type === 'check' ? 1 : num(f, 'target'),
      unit: unit || val(f, 'unit'),
      type: type as Version['type'],
      from,
      through: until ? monday(until) : null,
      state: val(f, 'state') as Version['state'],
    }
    ensure(version.reason, '行動する理由を入力してください。')
    ensure(validAmount(version.type, version.target), '目標量を確認してください。')
    if (
      !confirm(
        '適用開始週　' +
          from +
          '（月）\n' +
          (v ? '変更前　' + details(v) + '\n変更後　' : '') +
          details(version) +
          '\nこの内容で保存しますか？',
      )
    )
      return
    if (
      await save((db) => {
        if (proposal) {
          ensure(goal.id === version.goalId, '候補の主目標を確認してください。')
          Object.assign(byId(db.proposals, proposal.id), stamp(proposal), { status: 'accepted' })
        }
        revise(db, version, now)
      })
    )
      close()
  }
  return (
    <Modal title={v ? '週間ノルマを改訂' : '週間ノルマを追加'} close={close}>
      <Form submit={submit} close={close} label="内容を確認">
        <Select
          label="年間目標"
          name="goalId"
          value={goal.id}
          required
          options={Object.fromEntries(
            d.goals
              .filter((g) => (g.status !== 'draft' && g.status !== 'archived') || g.id === goal.id)
              .map((g) => [g.id, g.year + '年　' + g.title]),
          )}
        />
        <Field
          label="ノルマ名"
          name="title"
          required
          defaultValue={v?.title ?? candidate?.title}
          placeholder="例　ウォーキング"
        />
        <Area name="reason" label="この行動を行う理由" required value={v?.reason ?? candidate?.reason} />
        <div className="grid">
          <Select name="type" label="測定方式" options={measures} value={type} onChange={set} />
          {type !== 'check' && (
            <Field
              label={'週の目標量 ' + unit}
              name="target"
              type="number"
              required
              min={unit ? 1 : 0.01}
              step={unit ? 1 : 0.01}
              defaultValue={v?.target ?? candidate?.target ?? ''}
            />
          )}
          {!unit && (
            <Field
              label="単位"
              name="unit"
              required
              defaultValue={v?.type === 'quantity' ? v.unit : ''}
            />
          )}
        </div>
        <div className="grid">
          {v ? (
            <strong>次週 {next} から適用</strong>
          ) : (
            <Select
              label="開始週"
              name="from"
              value={start === next ? next : now}
              options={{ [now]: '今週 ' + now, [next]: '来週 ' + next }}
            />
          )}
          <Field
            type="date"
            label="終了週に含まれる日"
            name="through"
            min={v ? next : now}
            defaultValue={v?.through && v.through >= next ? v.through : ''}
          />
        </div>
        <Select name="state" label="状態" options={states} value={v?.state} />
        <label className="check">
          <input type="checkbox" required />
          自分で実行できる行動と無理のない量を確認しました
        </label>
      </Form>
    </Modal>
  )
}

function LogForm({ p, l, close }: { p: Plan; l?: Log } & Close) {
  const { save, today } = useApp()
  const max = add(p.week, 6) < today ? add(p.week, 6) : today
  return (
    <Modal title={p.title + 'の記録' + (l ? 'を編集' : '')} close={close}>
      <Form
        close={close}
        submit={async (f) => {
          const entry = {
            id: l?.id ?? crypto.randomUUID(),
            planId: p.id,
            amount: p.type === 'check' ? 1 : num(f, 'amount'),
            performedOn: val(f, 'date'),
            note: val(f, 'note'),
          }
          if (await save((db) => logAction(db, entry, today, !!l))) close()
        }}
      >
        <Field
          label="実行日"
          type="date"
          name="date"
          required
          min={p.week}
          max={max}
          defaultValue={l?.performedOn ?? max}
        />
        {p.type !== 'check' && (
          <Field
            label={'記録量（' + p.unit + '）'}
            type="number"
            name="amount"
            required
            min={p.type === 'quantity' ? 0.01 : 1}
            step={p.type === 'quantity' ? 0.01 : 1}
            defaultValue={l?.amount ?? (p.type === 'count' ? 1 : '')}
          />
        )}
        <Area name="note" label="一言メモ" value={l?.note} />
      </Form>
    </Modal>
  )
}
function PlanCard({ p }: { p: Plan }) {
  const { d, now, save, today, busy } = useApp()
  const [mode, set] = useState<'history' | 'record' | 'exclude' | 'edit'>(),
    [log, pick] = useState<Log>()
  const close = () => {
    set(undefined)
    pick(undefined)
  }
  const value = actual(d, p),
    done = value >= p.target,
    logs = logsFor(d, p),
    future = p.week > now
  const version = latest(d).find((v) => v.quotaId === p.quotaId)!
  const quick = p.type === 'count' || p.type === 'check'
  function record() {
    if (!quick || p.week < now) {
      set('record')
      return
    }
    const id = crypto.randomUUID()
    save(
      (db) =>
        logAction(
          db,
          {
            id,
            amount: 1,
            note: '',
            performedOn: p.week === now ? today : add(p.week, 6),
            planId: p.id,
          },
          today,
        ),
      '記録しました',
    )
  }
  function undo(l: Log) {
    if (confirm(l.performedOn + ' の ' + l.amount + p.unit + ' を取り消しますか？'))
      save((db) => cancel(db, l.id), '取り消しました')
  }
  return (
    <section className={'panel plan ' + (p.excludedAt ? 'excluded' : done ? 'done' : '')}>
      <div className="row">
        <small>
          {p.categoryName} 〉 {p.goalTitle}
        </small>
        <span className="pill">
          {done && !p.excludedAt && <Check />}
          {status(p, value, now)}
        </span>
      </div>
      <div className="row">
        <div>
          <h2>{p.title}</h2>
          <p className="note">{p.reason}</p>
        </div>
        <div className="inline">
          <strong>
            {value} / {p.target} {p.unit}
          </strong>
          {!future && !p.excludedAt && !(p.type === 'check' && done) && (
            <button className="primary" onClick={record} disabled={busy}>
              {p.week < now
                ? '記録'
                : p.type === 'count'
                  ? '+1'
                  : p.type === 'check'
                    ? 'チェック'
                    : '記録'}
            </button>
          )}
        </div>
      </div>
      <progress aria-label="進捗" max={p.target} value={Math.min(value, p.target)} />
      {p.excludedAt && <p className="note">{p.excludedReason}</p>}
      {!future && (
        <div className="inline tools">
          <button className="plain" onClick={() => set('history')}>
            <History />
            記録履歴
          </button>
          {logs.length > 0 && (
            <button className="plain" onClick={() => undo(logs.at(-1)!)}>
              <RotateCcw />
              取消
            </button>
          )}
          <button
            className="plain"
            onClick={() =>
              p.excludedAt
                ? save((db) => {
                    const plan = byId(db.plans, p.id)
                    Object.assign(plan, stamp(plan), { excludedAt: null, excludedReason: '' })
                  })
                : set('exclude')
            }
          >
            <Pause />
            {p.excludedAt ? '対象外を解除' : 'この週は対象外'}
          </button>
          <button className="plain" onClick={() => set('edit')}>
            <Pencil />
            改訂
          </button>
        </div>
      )}
      {mode === 'edit' && (
        <QuotaEditor version={version} goal={byId(d.goals, version.goalId)} start={now} close={close} />
      )}
      {mode === 'exclude' && (
        <Modal title="この週を対象外にする" close={close}>
          <Form
            close={close}
            label="対象外にする"
            submit={async (f) => {
              if (
                await save((db) => {
                  const plan = byId(db.plans, p.id)
                  Object.assign(plan, stamp(plan), {
                    excludedAt: new Date().toISOString(),
                    excludedReason: val(f, 'reason'),
                  })
                })
              )
                close()
            }}
          >
            <p>記録を残したまま、週の集計から外します。</p>
            <Area label="理由（任意）" name="reason" />
          </Form>
        </Modal>
      )}
      {mode === 'record' && <LogForm p={p} l={log} close={close} />}
      {mode === 'history' && (
        <Modal title={p.title + 'の記録履歴'} close={close}>
          <div className="stack">
            {!logs.length && <p>まだ記録はありません。</p>}
            {logs.map((l) => (
              <div className="row divider" key={l.id}>
                <div>
                  {l.performedOn}　{l.amount}
                  {p.unit}
                  <p className="note">{l.note}</p>
                </div>
                <div className="inline">
                  <button
                    onClick={() => {
                      pick(l)
                      set('record')
                    }}
                  >
                    編集
                  </button>
                  <button onClick={() => undo(l)}>取消</button>
                </div>
              </div>
            ))}
            {!p.excludedAt && !(p.type === 'check' && done) && (
              <button onClick={() => set('record')}>
                <Plus />
                日付・メモを指定して記録
              </button>
            )}
          </div>
        </Modal>
      )}
    </section>
  )
}
export function Home() {
  const { d, week, now, today, go } = useApp()
  const { plans, done, total, excluded } = stats(d, week)
  const [editor, set] = useState<Goal | null>()
  const goals = d.goals
    .filter((g) => g.status !== 'draft' && g.status !== 'archived')
    .sort((a, b) => Math.abs(a.year - yearOf(today)) - Math.abs(b.year - yearOf(today)))
  const future = week > now,
    current = week === now
  const label = current ? '今週' : future ? 'これからの週' : '過去の週'
  const review = d.weekly.find((r) => r.week === week)
  const addQuota = () => set(goals[0] ?? null)
  return (
    <>
      <header>
        <h1>{current ? '今週の目標' : future ? 'これからの目標' : '過去の目標'}</h1>
        <WeekPicker />
      </header>
      <section className="hero">
        <div className="heroInfo">
          <div className="inline heroLabel">
            {future ? <CalendarDays /> : <ChartNoAxesColumn />}
            {label}の{future ? '予定' : '進捗'}
          </div>
          {total ? (
            <div className="metric">
              {future ? '予定' : '達成'} <b>{future ? total : done}</b>
              {!future && ' / ' + total} 件
            </div>
          ) : (
            <h2>{current ? '今週' : 'この週'}のノルマはありません</h2>
          )}
          {!!excluded && <small>対象外 {excluded}件</small>}
          <div className="days">
            {[...'月火水木金土日'].map((day, i) => {
              const date = add(week, i)
              return (
                <div
                  key={day}
                  className={date === today ? 'today' : ''}
                  aria-current={date === today ? 'date' : undefined}
                >
                  <small>{day}</small>
                  <strong>{Number(date.slice(-2))}</strong>
                </div>
              )
            })}
          </div>
        </div>
      </section>
      <div className="row sectionTitle">
        <h2>
          <ListChecks />
          週間ノルマ
        </h2>
        {current && (
          <button className="primary" onClick={addQuota}>
            <Plus />
            ノルマを追加
          </button>
        )}
      </div>
      <div className="stack">
        {!plans.length && (
          <div className="panel empty">
            <div className="notebook" />
            <h2>
              {future
                ? 'この週の予定はありません'
                : !current
                  ? 'この週の記録はありません'
                  : goals.length
                    ? '今週の行動を決めましょう'
                    : 'まずは年間目標を立てましょう'}
            </h2>
            <p>
              {!current
                ? '週を切り替えて、ほかの週の目標を確認できます。'
                : goals.length
                  ? '年間目標に向けて、自分のペースでできる行動を選びます。'
                  : 'なりたい自分を思い描いて、今週の小さな行動につなげましょう。'}
            </p>
            {current ? (
              <button className="outline" onClick={addQuota}>
                {goals.length ? '週間ノルマを作成' : '年間目標を作成'}
                <ArrowRight />
              </button>
            ) : (
              <button onClick={() => go('week')}>今週に戻る</button>
            )}
          </div>
        )}
        {plans
          .sort((a, b) => a.goalId.localeCompare(b.goalId))
          .map((p) => (
            <PlanCard p={p} key={p.id} />
          ))}
        {!future && (
          <button className="panel reviewLink" onClick={() => go('review/weekly/' + week)}>
            <span>
              <BookOpen />
            </span>
            <div>
              <h3>{current ? '今週' : 'この週'}の振り返り</h3>
              <small>
                {review
                  ? '保存した振り返りを確認する'
                  : 'できたことや、次の週に試したいことを残しましょう。'}
              </small>
            </div>
            <ChevronRight />
          </button>
        )}
      </div>
      {editor === null && (
        <GoalEditor year={yearOf(today)} close={() => set(undefined)} done={(g) => set(g)} />
      )}
      {editor && <QuotaEditor goal={editor} close={() => set(undefined)} start={now} />}
    </>
  )
}
