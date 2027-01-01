import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { useApp } from './shared'

function useAppUpdates() {
  const [ready, setReady] = useState<ServiceWorker>()
  const [status, show] = useState('')
  const [checking, setChecking] = useState(false)
  const observe = useCallback((registration: ServiceWorkerRegistration) => {
    if (registration.waiting && registration.active) {
      setReady(registration.waiting)
      show('新しいバージョンを利用できます。')
    } else if (registration.installing) {
      show('アプリをダウンロード中です。')
    } else {
      show('現在のバージョンが最新です。')
    }
  }, [])
  const check = useCallback(async () => {
    if (!('serviceWorker' in navigator)) {
      show('このブラウザでは更新を確認できません。')
      return
    }
    setChecking(true)
    try {
      const reg = await navigator.serviceWorker.getRegistration()
      if (!reg) {
        show('初回の準備中です。少し待ってからお試しください。')
        return
      }
      if (!reg.waiting && !reg.installing) await reg.update()
      observe(reg)
    } catch {
      show('更新を確認できません。オンラインでお試しください。')
    } finally {
      setChecking(false)
    }
  }, [observe])
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    let live = true
    const stop = new AbortController()
    const options = { signal: stop.signal }
    navigator.serviceWorker.ready.then((reg) => {
      if (!live) return
      function watch() {
        const worker = reg.installing
        if (!worker) return
        worker.addEventListener(
          'statechange',
          () => {
            if (worker.state === 'installed') observe(reg)
            if (worker.state === 'redundant')
              show('更新を取得できませんでした。もう一度お試しください。')
          },
          options,
        )
      }
      watch()
      reg.addEventListener('updatefound', watch, options)
      if (reg.waiting || reg.installing) observe(reg)
      document.addEventListener(
        'visibilitychange',
        () => {
          if (!document.hidden) void check()
        },
        options,
      )
      navigator.serviceWorker.addEventListener(
        'controllerchange',
        () => {
          if (ready) show('更新を適用しました。再読み込みしてください。')
        },
        options,
      )
    })
    return () => {
      live = false
      stop.abort()
    }
  }, [observe, check, ready])
  return { ready, check, status, checking }
}
export function UpdateNotice() {
  const { ready } = useAppUpdates()
  return ready ? (
    <p className="inset">
      <a href="#settings">アプリの更新があります。設定で確認する</a>
    </p>
  ) : null
}
export function AppUpdate() {
  const { busy } = useApp()
  const { ready, status, check, checking } = useAppUpdates()
  const [applying, start] = useState(false)
  async function apply() {
    if (busy || applying || !ready) return
    if (
      document.querySelector('form[data-edited]') &&
      !confirm('保存していない入力は失われます。アプリを更新しますか？')
    )
      return
    if (ready.state === 'activated') {
      location.reload()
      return
    }
    start(true)
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true })
    ready.postMessage('APPLY_UPDATE')
  }
  return (
    <section className="panel stack">
      <div className="row">
        <h2>
          <RefreshCw />
          アプリの更新
        </h2>
        <small>GitHub Pages版 ・ {process.env.NEXT_PUBLIC_APP_VERSION}</small>
      </div>
      <small>
        記録はこの端末に保存されます。Macとの自動同期は利用できません。アプリを更新しても保存済みの記録は残ります。
      </small>
      {status && <p aria-live="polite">{status}</p>}
      <div className="inline">
        {ready ? (
          <button className="primary" disabled={busy || applying} onClick={apply}>
            {applying ? '更新中…' : '更新して再読み込み'}
          </button>
        ) : (
          <button onClick={check} disabled={checking}>
            {checking ? '確認中…' : '更新を確認'}
          </button>
        )}
      </div>
    </section>
  )
}
