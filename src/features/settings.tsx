import { AppUpdate, LocalVersion } from './updates'
import { pages } from '../app/edition'
import { Excel } from './excel'
import { Proposals } from './portable'
import { useReplication } from '../sync/provider'
import { call } from '../sync/api'
import { useState } from 'react'
import { Archive, Download, Plus, Upload, Trash2, RotateCcw, HardDrive } from 'lucide-react'
import { DB, byId, fresh, stamp, ensure } from '../domain/model'
import { add } from '../domain/dates'
import { csv, period, reports, restore } from '../domain/backup'
import { Field, Form, Modal, Select, num, useApp, val } from './shared'

function download(name: string, content: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([content], { type: name.endsWith('json') ? 'application/json' : 'text/csv;charset=utf-8' }),
  )
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
export function Settings() {
  const { d, save, now, today, go } = useApp()
  const { s: local, status } = useReplication()
  const s = d.settings
  const [selection, selectZone] = useState<{ revision: string; zone: string }>()
  const zone = selection?.revision === s.updatedAt ? selection.zone : (s.pending?.timezone ?? s.timezone)
  const [preview, show] = useState<DB | null>(),
    [error, report] = useState('')
  const next = add(now, 7)
  const zones = Array.from(
    new Set([s.timezone, zone, 'Asia/Tokyo', 'UTC', ...Intl.supportedValuesOf('timeZone')]),
  )
  function backup() {
    download(
      'LifeMap-' + today + '.json',
      JSON.stringify({ ...d, exportedAt: new Date().toISOString() }, null, 2),
    )
  }
  const reportData = reports(d, now)
  return (
    <>
      <header>
        <h1>設定</h1>
      </header>
      <div className="stack">
        <section className="panel stack">
          <div className="row">
            <h2>データ管理</h2>
            <Excel settings />
          </div>
          <small>
            人生計画JSON・Excelの追加と差分確認ができます。全体のバックアップは下の「JSONから復元」で読み込んでください。
          </small>
        </section>
        <Proposals />
        {pages ? (
          <AppUpdate />
        ) : (
          <section className="panel row">
            <div>
              <h2>端末同期</h2>
              <small>{status}</small>
            </div>
            <button className="primary" onClick={() => go('sync')}>
              端末同期を開く
            </button>
          </section>
        )}
        {!pages && <LocalVersion />}
        <section className="panel" key={s.updatedAt}>
          <Form
            submit={(f) =>
              save((db) => {
                const pending = zone === s.timezone ? null : { timezone: zone, from: next }
                Object.assign(db.settings, stamp(db.settings), {
                  baseYear: num(f, 'year'),
                  age: val(f, 'age') ? num(f, 'age') : null,
                  pending,
                })
              })
            }
          >
            <h2>人生マップと週の設定</h2>
            <div className="grid">
              <Field
                name="year"
                label="基準年"
                required
                type="number"
                min={1000}
                max={9989}
                defaultValue={s.baseYear}
              />
              <Field
                name="age"
                label="基準年の1月1日時点の年齢（任意）"
                type="number"
                min={0}
                max={150}
                defaultValue={s.age ?? ''}
              />
            </div>
            <Select
              label="タイムゾーン"
              name="zone"
              value={zone}
              options={zones}
              onChange={(value) => selectZone({ revision: s.updatedAt, zone: value })}
            />
            <small>現在は {s.timezone} で月曜始まりです。基準年を変えても節目は元の年に残ります。</small>
            {s.timezone !== zone && (
              <div className="inset">
                次週の {next}（月）から {zone} の現地日付で週を作成します。次週は {next} 0時 〜{' '}
                {add(next, 7)} 0時の直前までです。過去の実行日は変わりません。
                <p>
                  次週の予定　
                  {d.versions
                    .filter(
                      (v) => v.state === 'active' && v.from <= next && (!v.through || v.through >= next),
                    )
                    .map((v) => v.title + ' ' + v.target + v.unit)
                    .join('、') || 'なし'}
                </p>
              </div>
            )}
          </Form>
        </section>
        <section className="panel stack">
          <h2>分野の管理</h2>
          {d.categories.map((c) => (
            <div key={c.id} className="row divider">
              <span>
                {c.name}
                {c.archivedAt ? '（保管）' : ''}
              </span>
              <div className="inline">
                <button
                  onClick={() => {
                    const name = prompt('分野の名称', c.name)?.trim()
                    if (name) save((db) => Object.assign(byId(db.categories, c.id), stamp(c), { name }))
                  }}
                >
                  名称変更
                </button>
                <button
                  disabled={!c.archivedAt && d.categories.filter((x) => !x.archivedAt).length === 1}
                  onClick={() =>
                    save((db) =>
                      Object.assign(byId(db.categories, c.id), stamp(c), {
                        archivedAt: c.archivedAt ? null : new Date().toISOString(),
                      }),
                    )
                  }
                >
                  {c.archivedAt ? (
                    <>
                      <RotateCcw />
                      戻す
                    </>
                  ) : (
                    <>
                      <Archive />
                      保管
                    </>
                  )}
                </button>
              </div>
            </div>
          ))}
          <button
            onClick={() => {
              const name = prompt('新しい分野の名称')?.trim()
              if (name) save((db) => db.categories.push({ ...stamp(), name, archivedAt: null }))
            }}
          >
            <Plus />
            分野を追加
          </button>
        </section>
        <section className="panel stack">
          <h2>
            <HardDrive />
            データとバックアップ
          </h2>
          <p>
            {pages
              ? '記録はこのブラウザに保存されます。Mac版との移行にはJSONを使えます。'
              : 'データはこのブラウザに保存され、登録した端末だけで同期します。同期はバックアップの代わりにはなりません。'}
            ブラウザのデータを消すと、バックアップがない記録は復元できません。
          </p>
          <small>JSON にはすべての個人データが含まれます。安全な場所に保管してください。</small>
          <div className="inline">
            <button className="primary" onClick={backup}>
              <Download />
              JSONを保存
            </button>
            <label className="file">
              <Upload />
              JSONから復元
              <input
                type="file"
                accept=".json,application/json"
                onChange={async (e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  if (file)
                    try {
                      report('')
                      show(restore(await file.text()))
                    } catch (err) {
                      report((err as Error).message)
                    }
                }}
              />
            </label>
          </div>
          {error && <p role="alert">{error}</p>}
          <h3>閲覧用CSV</h3>
          <div className="inline">
            {Object.entries(reportData).map(([name, rows]) => (
              <button key={name} onClick={() => download(name + '.csv', csv(rows))}>
                <Download />
                {name}
              </button>
            ))}
          </div>
          <small>CSV からの復元はできません。復元には JSON を使ってください。</small>
        </section>
        <section className="panel row">
          <h3>データの初期化</h3>
          <button className="warn" onClick={() => show(null)}>
            <Trash2 />
            データを全削除
          </button>
        </section>
      </div>
      {preview !== undefined && (
        <Modal
          title={preview ? 'バックアップの復元' : 'すべてのデータを削除'}
          close={() => show(undefined)}
        >
          <Form
            close={() => show(undefined)}
            danger
            label={preview ? '全置換して復元' : '完全に削除'}
            submit={async (f) => {
              ensure(f.has('accept'), '確認が必要です。')
              if (local.replica.mode)
                await call(local.replica, 'leave').catch(() => {
                  if (
                    !confirm(
                      'Macに接続できません。Mac側でも登録解除が必要です。この端末だけで続行しますか？',
                    )
                  )
                    throw Error('中止しました。')
                })
              if (
                await save(
                  (db) => Object.assign(db, preview ?? fresh()),
                  preview ? '復元しました' : '初期化しました',
                  true,
                )
              ) {
                show(undefined)
                go('week')
              }
            }}
          >
            {preview && (
              <div className="inset">
                復元対象　{period(preview)}
                <p>
                  理想像 {preview.visions.length}件、年間目標 {preview.goals.length}件、ノルマ{' '}
                  {preview.quotas.length}件、週プラン {preview.plans.length}件、行動記録{' '}
                  {preview.logs.length}件、レビュー{' '}
                  {preview.weekly.length +
                    preview.monthly.length +
                    preview.quarterly.length +
                    preview.annual.length}
                  件、自己評価 {preview.confidence.length}件
                </p>
              </div>
            )}
            <p>
              このブラウザにある設定・目標・全記録を{preview ? '置き換えます' : '削除します'}。
              {!pages && '同期は解除され、再登録が必要になります。'}
              元に戻せないので、先にバックアップを保存してください。
            </p>
            <button type="button" onClick={backup}>
              <Download />
              現在のJSONを保存
            </button>
            <label className="check">
              <input type="checkbox" name="accept" required />
              現在の全データが消えることに同意します
            </label>
          </Form>
        </Modal>
      )}
    </>
  )
}
