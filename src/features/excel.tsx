import { pages } from '../app/edition'
import { PlanPreview } from './portable'
import { Input, limit, parsePlan } from '../domain/portable/parse'
import { useState } from 'react'
import { FileSpreadsheet } from 'lucide-react'
import { applyExcel, existing, matchingGoal, labels, readExcel, Source, Workbook } from '../domain/excel'
import { Form, Modal, Select, useApp } from './shared'
import { ensure } from '../domain/model'
import { useReplication } from '../sync/provider'

function Preview({ row, base }: { row: Source; base: number }) {
  const { d } = useApp()
  const { old, before, ambiguous, fromJSON } = existing(d, row)
  const empty = Object.values(row.values).every((v) => !v.trim())
  const changed = Object.keys(row.values).filter((k) => row.values[k] !== (before[k] ?? ''))
  const [mode, set] = useState(old ? 'keep' : empty || ambiguous ? 'skip' : 'new')
  const goals = old && mode !== 'new' ? matchingGoal(d, old.id, base, row.values[base]) : []
  const [draft, setDraft] = useState(false)
  const title = ambiguous
    ? '複数候補'
    : old
      ? changed.length
        ? '変更候補'
        : '一致'
      : empty
        ? '空の候補'
        : '新規'
  const options: Record<string, string> = old
    ? { keep: '既存を保持', update: '選択した項目のみ更新', new: '別の理想として登録', skip: 'スキップ' }
    : { new: '新規登録', skip: 'スキップ' }
  return (
    <div className="inset stack">
      <strong>
        {row.row}行　{row.category} / {row.hint}　<small>{title}</small>
      </strong>
      {fromJSON && <small>人生計画JSONの同じ行と照合しました。</small>}
      <Select label="取込方法" options={options} value={mode} name={'mode' + row.row} onChange={set} />
      <details open={mode === 'update'}>
        <summary>
          セルの内容と差分　未入力 {Object.values(row.values).filter((x) => !x).length}件
        </summary>
        {Object.entries(row.values).map(([k, v]) => (
          <div className="divider" key={k}>
            <strong>{labels[k as keyof typeof labels] ?? k + '年'}</strong>
            {old && changed.includes(k) && <p className="note">現在　{before[k] || '空欄'}</p>}
            <p>{v || '空欄'}</p>
            {mode === 'update' && changed.includes(k) && (
              <label className="check">
                <input type="checkbox" name={row.row + ':' + k} />
                この変更を反映
              </label>
            )}
          </div>
        ))}
      </details>
      {mode === 'update' && changed.some((k) => !row.values[k]) && (
        <label className="check">
          <input type="checkbox" name={'clear' + row.row} />
          選択した項目を空欄にすることも許可
        </label>
      )}
      {!!row.values[base].trim() && mode !== 'skip' && (
        <label className="check">
          <input
            type="checkbox"
            name={'draft' + row.row}
            checked={draft}
            onChange={(e) => setDraft(e.target.checked)}
          />
          {base}年の節目から年間目標の下書きを作成
        </label>
      )}
      {draft && goals.length > 0 && mode !== 'skip' && (
        <Select
          label={'重複候補　' + goals.map((g) => g.title).join('、')}
          required
          name={'draftMode' + row.row}
          options={
            goals.length === 1
              ? { '': '選択してください', reuse: '既存の目標と関連付ける', new: '別の下書きとして追加' }
              : { '': '選択してください', new: '別の下書きとして追加' }
          }
        />
      )}
    </div>
  )
}
export function Excel({ settings = false }: { settings?: boolean }) {
  const [json, setJSON] = useState<{ input: Input; revision: number }>()
  const [result, success] = useState<{ year: number; added: number; changed: number; pending: number }>()
  const { save, d, go } = useApp()
  const { s } = useReplication()
  const [open, show] = useState(false),
    [problem, error] = useState(''),
    [busy, loading] = useState(false)
  const [preview, set] = useState<{ book: Workbook; revision: number }>()
  function close() {
    show(false)
    setJSON(undefined)
    success(undefined)
    set(undefined)
    error('')
  }
  async function load(file?: File) {
    if (!file || busy) return
    loading(true)
    setJSON(undefined)
    error('')
    set(undefined)
    try {
      if (!/\.xlsx$/i.test(file.name)) {
        ensure(file.size <= limit, '人生計画JSONは5MBまでです。')
        const input = await parsePlan(new Uint8Array(await file.arrayBuffer()))
        setJSON({ input, revision: s.revision })
        return
      }
      const book = await readExcel(file)
      ensure(!d.imports.some((i) => i.hash === book.hash), 'この内容は取込済みです。')
      set({ book, revision: s.revision })
    } catch (e) {
      error('取込できません。' + (e as Error).message)
    } finally {
      loading(false)
    }
  }
  const book = preview?.book
  return (
    <>
      <button className="primary" onClick={() => show(true)}>
        <FileSpreadsheet />
        {settings ? '人生計画をインポート' : 'Excelから取り込む'}
      </button>
      {open && (
        <Modal
          title={result ? '取り込みました' : book || json ? '取込プレビュー' : '人生計画をインポート'}
          close={close}
        >
          {result ? (
            <div className="stack">
              <p>
                追加 {result.added}件、変更 {result.changed}件、保留 {result.pending}項目
              </p>
              <p>
                端末への保存が完了しました。
                {!pages && '登録端末との同期状況は「端末同期」で確認できます。'}
              </p>
              <button
                className="primary"
                onClick={() => {
                  close()
                  go('map')
                }}
              >
                人生マップを開く
              </button>
              <button
                onClick={() => {
                  close()
                  go('goals/' + result.year)
                }}
              >
                年間目標を開く
              </button>
              <button onClick={close}>完了</button>
            </div>
          ) : (
            <div className="stack">
              <label
                className="inset"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault()
                  load(e.dataTransfer.files[0])
                }}
              >
                人生計画JSON または「人生マップ」のタイムチャートを選択・ドロップ
                <input
                  type="file"
                  accept=".xlsx,.json,application/json"
                  disabled={busy}
                  onChange={(e) => {
                    load(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
              </label>
              <small>
                JSONは5MB、Excelは10MBまで。ファイルはこの端末で読み取ります。
                {!pages && '確定後は登録済みの端末に取込内容が同期されます。'}
                事前に設定からJSONを保存できます。
              </small>
              {busy && <p>読み取り中…</p>}
              {problem && <p role="alert">{problem}</p>}
              {json && <PlanPreview key={json.input.hash} {...json} close={close} success={success} />}
              {book && (
                <Form
                  close={close}
                  label="取り込む"
                  submit={async (f) => {
                    ensure(
                      preview.revision === s.revision,
                      'データが変更されました。ファイルをもう一度選択してください。',
                    )
                    ensure(
                      [...f].some(([key, v]) => key.startsWith('mode') && v !== 'skip'),
                      '対象の行を選んでください。',
                    )
                    if (await save((db) => applyExcel(db, book, f), '人生マップに取り込みました')) {
                      close()
                      if ([...f.keys()].some((k) => k.startsWith('draft'))) go('goals/' + book.baseYear)
                    }
                  }}
                >
                  <h3>
                    {book.filename}　{book.rows.length}件
                  </h3>
                  <small>
                    対象期間　{book.baseYear}〜{book.baseYear + 10}年　
                    {book.age !== null && '年初 ' + book.age + '歳'}
                  </small>
                  {book.warnings.map((w, i) => (
                    <p className="note" key={i}>
                      {w}
                    </p>
                  ))}
                  {d.settings.baseYear !== book.baseYear && (
                    <p>
                      現在の基準年は{d.settings.baseYear}年です。表示期間外の節目も元の年で保存します。
                    </p>
                  )}
                  <label className="check">
                    <input type="checkbox" name="settings" />
                    ファイルの基準年と年齢を設定に反映する
                  </label>
                  {book.rows.map((row) => (
                    <Preview key={row.row} row={row} base={book.baseYear} />
                  ))}
                </Form>
              )}
              <details>
                <summary>取込履歴　{d.imports.length + d.planImports.length}件</summary>
                {d.planImports.toReversed().map((b) => (
                  <div key={b.id} className="divider">
                    <strong>
                      {b.year}年の人生計画　改訂 {b.revision}
                    </strong>
                    <p className="note">
                      {new Date(b.updatedAt).toLocaleString('ja-JP')}　採用済み {b.accepted.length}
                      項目　保留 {b.pending.length}項目
                    </p>
                  </div>
                ))}
                {d.imports.toReversed().map((i) => (
                  <div key={i.id} className="divider">
                    <strong>
                      {i.filename}　{i.rows.length}件
                    </strong>
                    <p className="note">
                      {new Date(i.createdAt).toLocaleString('ja-JP')}　{i.warnings.join(' / ')}
                    </p>
                  </div>
                ))}
              </details>
            </div>
          )}
        </Modal>
      )}
    </>
  )
}
