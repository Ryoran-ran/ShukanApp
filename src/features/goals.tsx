import { Excel } from './excel'
import { useState } from 'react'
import { Plus, ArrowRight, Pencil, MapPin, Archive, Target } from 'lucide-react'
import { DB, Goal, Criterion, stamp, put, byId, statuses, ensure, Version } from '../domain/model'
import { age, add, yearOf } from '../domain/dates'
import { activeCriteria, describe, latest, saveGoal, revise } from '../domain/rules'
import { Area, Close, Field, Form, Modal, Select, useApp, val, num, Year } from './shared'
import { QuotaEditor, QuotaList } from './week'

type Vision = DB['visions'][number]
type Milestone = DB['milestones'][number]
function categories(d: DB, current?: string) {
  return Object.fromEntries(
    d.categories.filter((c) => !c.archivedAt || c.id === current).map((c) => [c.id, c.name]),
  )
}
export function MapPage() {
  const { d, save, go } = useApp()
  const { baseYear, age: baseAge } = d.settings
  const years = Array.from({ length: 11 }, (_, i) => baseYear + i)
  const [year, setYear] = useState(baseYear)
  const [editing, edit] = useState<{ categoryId: string; v?: Vision }>()
  const [cell, select] = useState<{ v: Vision; y: number }>()
  const [source, setSource] = useState<Milestone>()
  const [archived, toggle] = useState(false)
  const label = (y: number) => y + '年 ' + age(baseYear, baseAge, y)
  const ms = (v: Vision, y: number) => d.milestones.find((m) => m.visionId === v.id && m.year === y)
  const m = cell && ms(cell.v, cell.y)
  const cellButton = (v: Vision, y: number) => (
    <button
      className="plain cell"
      onClick={() => select({ v, y })}
      aria-label={v.title + ' ' + label(y) + 'の節目'}
    >
      {ms(v, y)?.description || <Plus />}
    </button>
  )
  return (
    <>
      <header>
        <h1>人生マップ</h1>
        <div className="inline">
          <button onClick={() => go('settings')}>基準年・年齢の設定</button>
          <Excel />
        </div>
      </header>
      <p className="muted">今の自分から、10年後の理想へ。各年の欄を選ぶと節目を記入できます。</p>
      <div className="mobileOnly">
        <Select
          label="表示する年"
          name="year"
          options={Object.fromEntries(years.map((y) => [y, label(y)]))}
          onChange={(v) => setYear(+v)}
        />
      </div>
      <div className="panel timeline">
        <div className="timelineGrid">
          <div className="line years">
            <strong>分野・理想像</strong>
            <span>現在の状態</span>
            {years.map((y) => (
              <span key={y}>{label(y)}</span>
            ))}
            <span>10年後の理想</span>
          </div>
          {d.categories
            .filter((c) => archived || !c.archivedAt)
            .map((c) => (
              <section key={c.id}>
                <div className="line cat">
                  <button className="plain" onClick={() => edit({ categoryId: c.id })}>
                    <MapPin />
                    {c.name}
                    {c.archivedAt ? '（保管）' : ''}
                    <Plus />
                  </button>
                </div>
                {d.visions
                  .filter((v) => v.categoryId === c.id && (archived || !v.archivedAt))
                  .map((v) => (
                    <div key={v.id} className="line vision">
                      <button className="plain" onClick={() => edit({ categoryId: c.id, v })}>
                        {v.title}
                        {v.archivedAt ? '（保管）' : ''}
                        <Pencil />
                      </button>
                      <span>
                        <small className="mobileOnly">現在</small>
                        {v.current || '—'}
                      </span>
                      {years.map((y) => (
                        <div key={y} className={year === y ? 'selectedYear' : 'otherYear'}>
                          <small className="mobileOnly">{label(y)}の節目</small>
                          {cellButton(v, y)}
                        </div>
                      ))}
                      <span>
                        <small className="mobileOnly">理想</small>
                        {v.ideal || '—'}
                      </span>
                    </div>
                  ))}
              </section>
            ))}
        </div>
      </div>
      <button className="plain" onClick={() => toggle(!archived)}>
        <Archive />
        {archived ? 'アーカイブを隠す' : 'アーカイブを表示'}
      </button>
      {editing && <VisionForm {...editing} close={() => edit(undefined)} />}
      {cell && (
        <Modal title={label(cell.y) + 'の節目'} close={() => select(undefined)}>
          <h3>{cell.v.title}</h3>
          <Form
            submit={async (f) => {
              const entry = {
                ...m,
                ...stamp(m),
                visionId: cell.v.id,
                year: cell.y,
                description: val(f, 'description'),
                control: (val(f, 'control') || null) as Milestone['control'],
              }
              if (await save((db) => put(db.milestones, entry))) {
                select(undefined)
                if (val(f, 'create')) setSource(entry)
              }
            }}
          >
            <Area label="理想の状態や節目" name="description" value={m?.description} />
            <Select
              label="節目の分類"
              name="control"
              options={{
                '': '未分類',
                '結果・希望': '結果・希望',
                '状態・能力': '状態・能力',
                自分の行動: '自分の行動',
              }}
              value={m?.control ?? ''}
            />
            <label className="check">
              <input type="checkbox" name="create" value="yes" />
              保存後、この節目から年間目標を作る
            </label>
          </Form>
        </Modal>
      )}
      {source && (
        <GoalEditor
          milestone={source}
          year={source.year}
          close={() => setSource(undefined)}
          done={(g) => go('goals/' + g.year)}
        />
      )}
    </>
  )
}
function VisionForm({ categoryId, v, close }: { categoryId: string; v?: Vision } & Close) {
  const { d, save } = useApp()
  return (
    <Modal title={v ? '理想像を編集' : '理想像を追加'} close={close}>
      <Form
        close={close}
        submit={async (f) => {
          if (
            await save((db) =>
              put(db.visions, {
                ...v,
                ...stamp(v),
                categoryId: val(f, 'category'),
                title: val(f, 'title'),
                current: val(f, 'current'),
                ideal: val(f, 'ideal'),
                success: val(f, 'success'),
                reason: val(f, 'reason'),
                archivedAt: f.has('archive') ? (v?.archivedAt ?? stamp().createdAt) : null,
              }),
            )
          )
            close()
        }}
      >
        <Select label="分野" name="category" options={categories(d, categoryId)} value={categoryId} />
        <Field label="理想像のタイトル" name="title" required defaultValue={v?.title} />
        <Area label="現在の状態" name="current" value={v?.current} />
        <Area label="10年後の理想" name="ideal" value={v?.ideal} />
        <Area label="理由" name="reason" value={v?.reason} />
        <Area label="実現の判断基準" name="success" value={v?.success} />
        {v && (
          <label className="check">
            <input name="archive" type="checkbox" defaultChecked={!!v.archivedAt} />
            アーカイブ
          </label>
        )}
      </Form>
    </Modal>
  )
}

function newCriterion(): Criterion {
  return {
    ...stamp(),
    goalId: '',
    title: '',
    type: '定性',
    control: '状態・能力',
    description: '',
    comparison: '以上',
    value: null,
    unit: '',
    archivedAt: null,
  }
}
function CriterionFields({ c, remove }: { c: Criterion; remove?: () => void }) {
  const [type, set] = useState<string>(c.type)
  return (
    <section className="inset stack">
      <div className="row">
        <strong>達成基準</strong>
        {remove && (
          <button type="button" className="plain" onClick={remove}>
            外す
          </button>
        )}
      </div>
      <Field name={c.id} label="基準の内容" defaultValue={c.title} required />
      <div className="grid">
        <Select
          name={'control' + c.id}
          label="分類"
          options={['状態・能力', '自分の行動', '結果・希望']}
          value={c.control}
        />
        <Select
          name={'type' + c.id}
          label="測定方式"
          options={['定性', '数値', '二値']}
          onChange={set}
          value={c.type}
        />
      </div>
      {type === '数値' && (
        <div className="grid">
          <Field
            label="目標値"
            name={'value' + c.id}
            type="number"
            step="any"
            required
            defaultValue={c.value ?? ''}
          />
          <Field label="単位" name={'unit' + c.id} required defaultValue={c.unit} />
          <Select
            name={'comparison' + c.id}
            label="比較"
            options={['以上', '以下', '等しい']}
            value={c.comparison}
          />
        </div>
      )}
      <Area name={'desc' + c.id} label="具体例・状態の説明" value={c.description} />
    </section>
  )
}
export function GoalEditor({
  goal,
  year,
  milestone,
  close,
  done,
}: { goal?: Goal; year: number; milestone?: Milestone; done?: (g: Goal) => void } & Close) {
  const { d, save, now } = useApp()
  const vision = d.visions.find((v) => v.id === (milestone?.visionId ?? goal?.visionId))
  const [rows, set] = useState(() =>
    goal && activeCriteria(d, goal).length ? activeCriteria(d, goal) : [newCriterion()],
  )
  async function submit(f: FormData) {
    const status = val(f, 'status') as Goal['status'],
      visionId = val(f, 'vision') || null
    const g: Goal = {
      ...goal,
      ...stamp(goal),
      status,
      categoryId: val(f, 'category'),
      visionId,
      milestoneId: visionId === vision?.id ? (milestone?.id ?? goal?.milestoneId ?? null) : null,
      title: val(f, 'title'),
      year: num(f, 'year'),
      reason: val(f, 'reason'),
      priority: val(f, 'priority'),
      due: val(f, 'due') || null,
      notes: val(f, 'notes'),
    }
    ensure(g.reason, '目的を入力してください。')
    const list = rows.map((c) => {
      const type = val(f, 'type' + c.id) as Criterion['type']
      return {
        ...c,
        title: val(f, c.id),
        control: val(f, 'control' + c.id) as Criterion['control'],
        type,
        value: type === '数値' ? num(f, 'value' + c.id) : null,
        unit: val(f, 'unit' + c.id),
        comparison: (val(f, 'comparison' + c.id) || '以上') as Criterion['comparison'],
        description: val(f, 'desc' + c.id),
      }
    })
    const linked = latest(d).filter(
      (v) => v.goalId === g.id && v.state !== 'ended' && (!v.through || v.through > now),
    )
    const end =
      goal &&
      goal.status !== status &&
      ['archived', 'achieved', 'paused'].includes(status) &&
      linked.length
    const state = status === 'paused' ? 'paused' : 'ended'
    if (goal && !confirm('「' + g.title + '」の変更を保存しますか？ 変更前の基準と実績は保持されます。'))
      return
    const stop =
      end &&
      confirm(
        '関連ノルマ ' +
          linked.length +
          '件を ' +
          add(now, 7) +
          ' から' +
          (state === 'paused' ? '休止' : '終了') +
          'しますか？ キャンセルを選ぶとノルマは維持されます。',
      )
    if (
      await save((db) => {
        saveGoal(db, g, list)
        if (stop) linked.forEach((v) => revise(db, { ...v, ...stamp(), from: add(now, 7), state }, now))
      })
    ) {
      close()
      done?.(g)
    }
  }
  return (
    <Modal title={goal ? '年間目標を編集' : '年間目標を追加'} close={close}>
      <Form submit={submit} close={close}>
        <div className="grid">
          <Field
            label="年度"
            name="year"
            type="number"
            min={1000}
            max={9999}
            required
            readOnly={!!goal}
            defaultValue={year}
          />
          <Select
            label="分野"
            name="category"
            required
            options={categories(d, goal?.categoryId ?? vision?.categoryId)}
            value={goal?.categoryId ?? vision?.categoryId}
          />
        </div>
        {d.visions.length > 0 && (
          <Select
            label="人生マップの理想像"
            name="vision"
            options={{
              '': '指定なし',
              ...Object.fromEntries(
                d.visions.filter((v) => !v.archivedAt || v === vision).map((v) => [v.id, v.title]),
              ),
            }}
            value={vision?.id}
          />
        )}
        <Field
          name="title"
          label="目標名"
          required
          defaultValue={goal?.title ?? milestone?.description}
        />
        <Area name="reason" label="目的・理由" required value={goal?.reason ?? vision?.reason} />
        {rows.map((c) => (
          <CriterionFields
            key={c.id}
            c={c}
            remove={rows.length > 1 ? () => set(rows.filter((r) => r.id !== c.id)) : undefined}
          />
        ))}
        <button type="button" onClick={() => set([...rows, newCriterion()])}>
          <Plus />
          基準を追加
        </button>
        <Select
          label="状態"
          name="status"
          options={Object.fromEntries(Object.entries(statuses).filter(([k]) => k !== 'draft'))}
          value={goal?.status === 'draft' ? 'not_started' : goal?.status}
        />
        <div className="grid">
          <Field label="期限" name="due" type="date" defaultValue={goal?.due ?? ''} />
          <Field label="優先度" name="priority" defaultValue={goal?.priority} />
        </div>
        <Area label="補足" name="notes" value={goal?.notes} />
      </Form>
    </Modal>
  )
}

export function EvidenceList({ c, month }: { c: Criterion; month?: string }) {
  const { d } = useApp()
  return d.evidence
    .filter((e) => e.criterionId === c.id && (!month || e.date.startsWith(month)))
    .map((e) => (
      <p key={e.id} className="note">
        {e.date}　{c.type === '数値' ? String(e.value) + c.unit : c.type === '二値' ? e.result : ''}{' '}
        {e.note}{' '}
        {e.url && (
          <a href={e.url} target="_blank" rel="noreferrer">
            参考URL
          </a>
        )}
      </p>
    ))
}
function EvidenceForm({ c, close }: { c: Criterion } & Close) {
  const { save, today } = useApp()
  return (
    <Modal title="実績・根拠を記録" close={close}>
      <h3>{c.title}</h3>
      <Form
        close={close}
        submit={async (f) => {
          if (
            await save((db) =>
              db.evidence.push({
                ...stamp(),
                criterionId: c.id,
                date: val(f, 'date'),
                note: val(f, 'note'),
                url: val(f, 'url'),
                result: (val(f, 'result') || '未確認') as DB['evidence'][number]['result'],
                value: c.type === '数値' ? num(f, 'value') : null,
              }),
            )
          )
            close()
        }}
      >
        <Field type="date" label="確認日" name="date" max={today} defaultValue={today} required />
        {c.type === '数値' && (
          <Field type="number" name="value" label={'実測値（' + c.unit + '）'} step="any" required />
        )}
        {c.type === '二値' && (
          <Select name="result" label="結果" options={['未確認', '実現', '未実現']} />
        )}
        <Area name="note" label="具体例・メモ" required={c.type === '定性'} />
        <Field name="url" type="url" label="参考URL" />
      </Form>
    </Modal>
  )
}
export function Goals({ initial }: { initial: number }) {
  const { d, today, go, now } = useApp()
  const year = initial >= 1000 && initial <= 9999 ? initial : yearOf(today)
  const [filter, set] = useState(''),
    [edit, open] = useState<Goal | null>(),
    [criterion, evidence] = useState<Criterion>(),
    [quota, change] = useState<{ goal: Goal; v?: Version }>()
  const goals = d.goals.filter((g) => g.year === year && (!filter || filter === g.categoryId))
  return (
    <>
      <header>
        <h1>年間目標</h1>
        <button className="primary" onClick={() => open(null)}>
          <Plus />
          年間目標を追加
        </button>
      </header>
      {d.themes
        .filter((t) => t.year === year)
        .map((t) => (
          <section key={t.id} className="planIntro theme">
            <small>{year}年のテーマ</small>
            <h2>{t.theme}</h2>
            <p>{t.statement}</p>
          </section>
        ))}
      <div className="row filters">
        <Year year={year} set={(y) => go('goals/' + y)} />
        <select aria-label="分野で絞り込み" value={filter} onChange={(e) => set(e.target.value)}>
          <option value="">すべての分野</option>
          {d.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div className="stack">
        {!goals.length && (
          <div className="panel empty">
            <Target size={42} />
            <h2>年間目標はまだありません</h2>
            <p>今年、どんな自分になりたいですか？</p>
            <button onClick={() => go('map')}>
              人生マップから考える
              <ArrowRight />
            </button>
          </div>
        )}
        {goals.map((g) => (
          <section className="panel stack" key={g.id}>
            <div className="row">
              <small>
                {byId(d.categories, g.categoryId).name}　{statuses[g.status]}
              </small>
              <button className="plain" onClick={() => open(g)}>
                <Pencil />
                編集
              </button>
            </div>
            <div>
              <h2>{g.title}</h2>
              <p>{g.reason}</p>
              {g.visionId && (
                <small>
                  理想像　{byId(d.visions, g.visionId).title}{' '}
                  {g.milestoneId && byId(d.milestones, g.milestoneId).year + '年の節目'}
                </small>
              )}
              <p className="note">
                {[g.priority && '優先度 ' + g.priority, g.due && '期限 ' + g.due, g.notes]
                  .filter(Boolean)
                  .join('　')}
              </p>
            </div>
            {d.goalLinks.some((l) => l.goalId === g.id) && (
              <details>
                <summary>関連する節目</summary>
                {d.goalLinks
                  .filter((l) => l.goalId === g.id)
                  .map((l) => (
                    <p key={l.id}>{byId(d.milestones, l.milestoneId).description}</p>
                  ))}
              </details>
            )}
            {g.status === 'draft' && activeCriteria(d, g).length > 0 && (
              <details>
                <summary>達成基準　{activeCriteria(d, g).length}件</summary>
                {activeCriteria(d, g).map((c) => (
                  <p key={c.id} className="note">
                    {describe(c)}
                  </p>
                ))}
              </details>
            )}
            {g.status === 'draft' ? (
              <p className="inset">
                取り込んだ下書きです。「編集」で目的と達成基準を確認し、保存して有効にしてください。
              </p>
            ) : (
              <>
                <h3>達成基準と実績</h3>
                {d.criteria
                  .filter((c) => c.goalId === g.id)
                  .map((c) => (
                    <div key={c.id} className="inset">
                      <div className="row">
                        <span>
                          {c.archivedAt ? '旧基準　' : ''}
                          {describe(c)}
                        </span>
                        {!c.archivedAt && (
                          <button onClick={() => evidence(c)}>
                            <Plus />
                            実績
                          </button>
                        )}
                      </div>
                      <EvidenceList c={c} />
                    </div>
                  ))}
                <div className="row">
                  <h3>週間ノルマ</h3>
                  <button onClick={() => change({ goal: g })}>
                    <Plus />
                    ノルマを追加
                  </button>
                </div>
                <QuotaList
                  versions={latest(d).filter((v) => v.goalId === g.id)}
                  edit={(v) => change({ goal: g, v })}
                />
              </>
            )}
          </section>
        ))}
      </div>
      {edit !== undefined && (
        <GoalEditor
          goal={edit ?? undefined}
          year={year}
          close={() => open(undefined)}
          done={(g) => {
            set('')
            if (year !== g.year) go('goals/' + g.year)
          }}
        />
      )}
      {criterion && <EvidenceForm c={criterion} close={() => evidence(undefined)} />}
      {quota && (
        <QuotaEditor goal={quota.goal} version={quota.v} close={() => change(undefined)} start={now} />
      )}
    </>
  )
}
