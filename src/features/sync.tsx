import { useEffect, useState } from 'react'
import { ArrowLeft, RefreshCw, Smartphone, ShieldCheck, QrCode, Download } from 'lucide-react'
import QRCode from 'qrcode'
import { z } from 'zod'
import { Field, Form, val, useApp } from './shared'
import { useReplication } from '../sync/provider'
import { Choice, digest, readPacket, emptyWorkspace } from '../sync/replica'
import { apiMessage, call, invite, joined, mac, openResult, poll, ApiError } from '../sync/api'
import { ensure } from '../domain/model'

const captions: Record<string, string> = {
  title: '名前',
  reason: '理由',
  status: '状態',
  year: '年度',
  name: '分野',
  amount: '記録量',
  note: 'メモ',
  performedOn: '実行日',
  cancelledAt: '取消日',
  week: '週',
  good: '良かったこと',
  improvements: '次週への工夫',
  blockers: '理由',
  blockerNote: '補足',
  proposals: '変更案',
  notes: '所感',
  scores: '自己評価',
  entries: '項目',
  current: '現状',
  ideal: '理想',
  target: '目標量',
  unit: '単位',
  from: '適用週',
  through: '終了週',
  state: '状態',
  description: '内容',
  success: '判断基準',
  archivedAt: '保管日',
}
function visible(value: unknown) {
  if (!value) return '削除済み'
  return Object.entries(value)
    .filter(
      ([k, v]) =>
        !k.endsWith('Id') && !['id', 'createdAt', 'updatedAt'].includes(k) && v !== null && v !== '',
    )
    .map(([k, v]) => (captions[k] ?? k) + '　' + (typeof v === 'object' ? JSON.stringify(v) : String(v)))
    .join('\n')
}
function Decisions() {
  const { conflicts, resolve } = useReplication()
  const [choices, choose] = useState<Choice>({})
  return (
    <section className="panel stack">
      <h2>同じ項目が両方で変更されました</h2>
      <p>残したい内容を選んでください。決めるまでは両端末の記録を保持します。</p>
      {conflicts.map((c) =>
        c.imports ? (
          <fieldset key={c.id} className="stack">
            <legend>Excelと人生計画JSONに同じ行の候補があります</legend>
            <div className="grid decisions">
              <div className="inset">
                Excel<p className="note">{c.imports.excel}</p>
              </div>
              <div className="inset">
                人生計画JSON<p className="note">{c.imports.json}</p>
              </div>
            </div>
            <small>
              統合すると、JSONの理想像と同じ年の節目にExcelの異なる文を追記し、関連先をまとめます。実績や有効な目標は個別に残ります。
            </small>
            <label className="check">
              <input
                type="radio"
                name={c.id}
                checked={choices[c.id] === 'separate'}
                onChange={() => choose({ ...choices, [c.id]: 'separate' })}
              />
              両方を別々に残す
            </label>
            {c.imports.safe && (
              <label className="check">
                <input
                  type="radio"
                  name={c.id}
                  checked={choices[c.id] === 'combine'}
                  onChange={() => choose({ ...choices, [c.id]: 'combine' })}
                />
                理想像と節目を統合し、年間目標は両方残す
              </label>
            )}
            {c.imports.safe && c.imports.drafts && (
              <label className="check">
                <input
                  type="radio"
                  name={c.id}
                  checked={choices[c.id] === 'drafts'}
                  onChange={() => choose({ ...choices, [c.id]: 'drafts' })}
                />
                下書きも統合する。「{c.imports.drafts[0]}」を「{c.imports.drafts[1]}
                」の補足に残し、理由をまとめる
              </label>
            )}
          </fieldset>
        ) : (
          <div key={c.id} className="grid decisions">
            {(['here', 'there'] as const).map((side) => (
              <label key={side} className="inset">
                <span className="check">
                  <input
                    type="radio"
                    name={c.id}
                    checked={choices[c.id] === side}
                    onChange={() => choose({ ...choices, [c.id]: side })}
                  />
                  {side === 'here' ? 'この端末' : '相手の端末'}
                </span>
                <p className="note">{visible(c[side])}</p>
              </label>
            ))}
          </div>
        ),
      )}
      <button
        className="primary"
        disabled={conflicts.some((c) => !choices[c.id])}
        onClick={() => {
          if (confirm('選んだ内容を保存して同期しますか？')) resolve(choices)
        }}
      >
        選択して同期
      </button>
    </section>
  )
}
export function SyncPage({ ticket }: { ticket?: string }) {
  const { go } = useApp()
  const { s, status, info, retry, conflicts, update } = useReplication()
  const r = s.replica
  const [problem, error] = useState(''),
    [busy, setBusy] = useState(false)
  const [server, opened] = useState<z.infer<typeof openResult>>()
  const [qr, display] = useState<{ url: string; image: string; expires: number }>()
  const [request, waiting] = useState<z.infer<typeof joined>>()
  const owner = mac()
  async function act(fn: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    error('')
    try {
      await fn()
    } catch (e) {
      error(apiMessage(e))
    } finally {
      setBusy(false)
    }
  }
  async function start() {
    let result
    try {
      result = openResult.parse(await call(r, 'open'))
    } catch (e) {
      if (
        !(
          e instanceof ApiError &&
          e.status === 403 &&
          confirm(
            'このMacでは別のブラウザが同期を管理しています。以前の端末登録をすべて解除して、ここで新しく開始しますか？ 各端末の記録は残ります。',
          )
        )
      )
        throw e
      await call(r, 'reset-owner', { confirmReset: true })
      result = openResult.parse(await call(r, 'open'))
    }
    if (!r.mode) await update({ configure: { mode: 'owner' } })
    opened(result)
    retry()
  }
  async function create() {
    const data = invite.parse(await call(r, 'invite'))
    const url = server!.url + '/#join/' + data.ticket
    display({
      url,
      image: await QRCode.toDataURL(url, { margin: 4, width: 320, errorCorrectionLevel: 'M' }),
      expires: data.expires,
    })
  }
  const requestCode = request?.code
  useEffect(() => {
    if (!request || r.mode) return
    let active = true
    const check = async () => {
      try {
        const admitted = z
          .object({ waiting: z.boolean().optional(), workspace: z.uuid().optional() })
          .parse(await call(r, 'admit'))
        if (!active || admitted.waiting) return
        ensure(admitted.workspace === request.workspace, '登録先が異なります。')
        if (r.workspace === request.workspace) {
          await update({ configure: { mode: 'peer' } })
          waiting(undefined)
          go('sync')
          return
        }
        const response = poll.parse(await call(r, 'poll', { workspace: request.workspace }))
        const incoming = readPacket(response.packet)
        ensure(
          incoming.workspace === request.workspace && (await digest(incoming)) === response.head,
          '初回データの確認に失敗しました。',
        )
        if (active) {
          await update({ adopt: true, incoming, configure: { mode: 'peer' } })
          waiting(undefined)
          go('sync')
        }
      } catch (e) {
        if (active) {
          error(apiMessage(e))
          if (e instanceof ApiError && e.status === 403) waiting(undefined)
        }
      }
    }
    const t = setInterval(check, 1500)
    return () => {
      active = false
      clearInterval(t)
    }
  }, [requestCode, s])
  useEffect(() => {
    if (!qr) return
    const t = setTimeout(() => display(undefined), Math.max(0, qr.expires - Date.now()))
    return () => clearTimeout(t)
  }, [qr])
  async function leave() {
    if (
      !confirm(
        r.mode === 'owner'
          ? 'すべての端末の登録を解除しますか？ 各端末の記録は残ります。'
          : 'この端末の同期を解除しますか？ 記録は残ります。',
      )
    )
      return
    try {
      await call(r, 'leave')
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 403)) throw e
    }
    await update({ configure: { mode: null, lastSync: null } })
    opened(undefined)
    display(undefined)
  }
  return (
    <>
      <header>
        <h1>端末同期</h1>
        <button onClick={() => go('settings')}>
          <ArrowLeft />
          設定に戻る
        </button>
      </header>
      <div className="stack">
        <section className="panel stack">
          <div className="row">
            <h2>
              <Smartphone />
              {r.name}
            </h2>
            <button
              disabled={busy}
              onClick={() =>
                act(async () => {
                  const name = prompt('端末名（48文字以内）', r.name)?.trim()
                  if (!name) return
                  ensure(name.length <= 48, '端末名は48文字以内で入力してください。')
                  if (r.mode) await call(r, 'rename', { name })
                  await update({ configure: { name } })
                })
              }
            >
              端末名を変更
            </button>
          </div>
          <div className="row">
            <strong>{status}</strong>
            {r.mode && (
              <button onClick={retry}>
                <RefreshCw />
                今すぐ同期
              </button>
            )}
          </div>
          <small>
            前回の同期　{r.lastSync ? new Date(r.lastSync).toLocaleString('ja-JP') : 'まだありません'}
            <br />
            ワークスペース　{r.workspace}
          </small>
          <p>
            登録後は同じWi-Fiでアプリを開くと、起動時・復帰時・保存時に自動同期します。接続できない間の記録もこの端末に残ります。
          </p>
          {problem && <p role="alert">{problem}</p>}
        </section>
        {!!conflicts.length && <Decisions key={s.revision + ':' + info?.head} />}
        {owner && (
          <section className="panel stack">
            <h2>
              <ShieldCheck />
              スマートフォンを登録
            </h2>
            <p>
              信頼できる自宅のWi-Fiで使ってください。Macで同期を有効にすると、同じネットワークにアプリを配信し、登録済みの端末間でデータを共有します。
            </p>
            {!server ? (
              <button disabled={busy} className="primary" onClick={() => act(start)}>
                {r.mode ? '登録手順を開く' : 'Macで同期を有効にする'}
              </button>
            ) : (
              <>
                <h3>1　初回のHTTPS設定</h3>
                <p>
                  下の証明書だけをAirDropで自分のiPhoneに送り、証明書の詳細でSHA-256が一致することを確認してください。プロファイルをインストールし、「設定
                  → 一般 → 情報 → 証明書信頼設定」でこの証明書を信頼します。
                </p>
                <a
                  className="file"
                  download="Life-Map.cer"
                  href={'data:application/pkix-cert;base64,' + server.certificate}
                >
                  <Download />
                  このMacの公開証明書を保存
                </a>
                <small>
                  SHA-256　{server.fingerprint}
                  <br />
                  有効期限　{new Date(server.expires).toLocaleDateString('ja-JP')}
                </small>
                <h3>2　iPhoneで登録</h3>
                <p>
                  iPhoneのカメラでQRコードを読み取ります。ホーム画面版で利用する場合は、先に下のアドレスをSafariで開いてホーム画面に追加し、そのアプリの「設定
                  → 端末同期」に招待URLを貼り付けてください。
                </p>
                <code>{server.url}</code>
                {!qr && !info?.request && (
                  <button disabled={busy || !info?.head} className="primary" onClick={() => act(create)}>
                    <QrCode />
                    登録用QRコードを表示
                  </button>
                )}
                {qr && !info?.request && (
                  <div className="pairCode">
                    <img src={qr.image} width={270} height={270} alt="端末登録用QRコード" />
                    <small>1回限り・{new Date(qr.expires).toLocaleTimeString('ja-JP')} まで有効</small>
                    <input
                      aria-label="招待URL"
                      value={qr.url}
                      readOnly
                      onClick={(e) => e.currentTarget.select()}
                    />
                    <div className="inline">
                      <button
                        onClick={() =>
                          act(async () => {
                            await navigator.clipboard.writeText(qr.url)
                          })
                        }
                      >
                        URLをコピー
                      </button>
                      <button
                        onClick={() =>
                          act(async () => {
                            await call(r, 'cancel')
                            display(undefined)
                          })
                        }
                      >
                        招待を取り消す
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
            {info?.request && (
              <div className="inset stack">
                <strong>{info.request.name} の照合コード</strong>
                <h2>{info.request.code}</h2>
                <p>
                  自分の端末に表示された番号と一致する場合だけ許可してください。目標と記録の全件が共有されます。
                </p>
                <div className="inline">
                  <button
                    disabled={busy}
                    className="primary"
                    onClick={() =>
                      act(async () => {
                        await call(r, 'approve', info.request!)
                        display(undefined)
                        retry()
                      })
                    }
                  >
                    一致を確認して許可
                  </button>
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(async () => {
                        await call(r, 'cancel')
                        display(undefined)
                        retry()
                      })
                    }
                  >
                    拒否
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
        {!owner && !r.mode && (
          <section className="panel stack">
            <h2>Macに接続</h2>
            {request ? (
              <>
                <p>{request.owner} に表示された番号と照合してください。</p>
                <h2>{request.code}</h2>
                <p>Macで承認を待っています…</p>
              </>
            ) : (
              <Form
                label="登録をリクエスト"
                submit={(f) =>
                  act(async () => {
                    const t = val(f, 'invite')
                    const url = t.startsWith('https:') ? new URL(t) : null
                    ensure(
                      !url || url.origin === location.origin,
                      'このMacの招待URLを入力してください。',
                    )
                    const token = url ? url.hash.slice(6) : t
                    ensure(/^[0-9a-f]{64}$/.test(token), '有効な招待URLを入力してください。')
                    waiting(
                      joined.parse(
                        await call(r, 'join', { invite: token, empty: emptyWorkspace(s.data) }),
                      ),
                    )
                  })
                }
              >
                {!emptyWorkspace(s.data) && (
                  <p>この端末にはデータがあります。同じワークスペースへの再登録のみ可能です。</p>
                )}
                {ticket ? (
                  <>
                    <p>Macのデータをこの端末に取り込みます。</p>
                    <input type="hidden" name="invite" value={ticket} />
                  </>
                ) : (
                  <Field name="invite" label="招待URL" required />
                )}
                <label className="check">
                  <input type="checkbox" required />
                  このMacと今後も自動で同期する
                </label>
              </Form>
            )}
          </section>
        )}
        {r.mode && (
          <section className="panel stack">
            <h2>登録済みの端末</h2>
            {info?.peers.map((peer) => (
              <div key={peer.id} className="row divider">
                <div>
                  <strong>{peer.name}</strong>
                  <p className="note">{peer.confirmed ? '最新データを受信済み' : '受信待ち'}</p>
                </div>
                {owner && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      act(async () => {
                        if (confirm(peer.name + ' の登録を解除しますか？')) {
                          await call(r, 'revoke', { id: peer.id })
                          retry()
                        }
                      })
                    }
                  >
                    登録解除
                  </button>
                )}
              </div>
            ))}
            <button className="warn" disabled={busy} onClick={() => act(leave)}>
              {owner ? '同期を停止して全端末を解除' : 'この端末の同期を解除'}
            </button>
          </section>
        )}
      </div>
    </>
  )
}
