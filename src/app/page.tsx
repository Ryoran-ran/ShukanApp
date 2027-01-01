'use client'
import { useEffect, useRef, useState } from 'react'
import { CalendarDays, Map, Target, BookOpen, Settings2, CheckCircle2 } from 'lucide-react'
import { repository, Snapshot } from '../repositories/local'
import { DB } from '../domain/model'
import { monday } from '../domain/dates'
import { todayIn } from '../domain/rules'
import { Context } from '../features/shared'
import { MapPage, Goals } from '../features/goals'
import { Home } from '../features/week'
import { Reviews } from '../features/reviews'
import { Replication, SyncLink, ConflictNotice } from '../sync/provider'
import { SyncPage } from '../features/sync'
import { pages, appPath } from './edition'
import { UpdateNotice } from '../features/updates'
import { Settings } from '../features/settings'

const nav = [
  ['week', '今週', CalendarDays],
  ['map', '人生マップ', Map],
  ['goals', '年間目標', Target],
  ['review', '振り返り', BookOpen],
  ['settings', '設定', Settings2],
] as const
function readRoute() {
  return location.hash.slice(1) || 'week'
}
const go = (route: string) => {
  location.hash = route
}
function getWeek(route: string, now: string) {
  const w = route.split('/').at(-1)!
  return /^\d{4}-\d\d-\d\d$/.test(w) && !isNaN(Date.parse(w)) && monday(w) === w ? w : now
}
export default function Page() {
  const [snap, setSnap] = useState<Snapshot>(),
    [route, setRoute] = useState('week'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [toast, notify] = useState(''),
    [offline, setOffline] = useState('')
  const lock = useRef(false)
  const [received, setReceived] = useState(0)
  const clock = useRef<{ db: DB; day: string } | null>(null)
  useEffect(() => {
    let live = true
    const load = async () => {
      const r = readRoute()
      try {
        const s = await repository.commit(undefined, undefined, getWeek(r, '') || undefined)
        if (live && readRoute() === r) {
          setRoute(r)
          setSnap(s)
          clock.current = { db: s.data, day: todayIn(s.data) }
          setError('')
        }
      } catch (e) {
        if (live) setError('保存領域を確認して再読み込みしてください。' + (e as Error).message)
      }
    }
    const change = () => {
      window.scrollTo(0, 0)
      load()
    }
    load()
    const refreshDay = () => {
      const current = clock.current
      if (!lock.current && current && todayIn(current.db) !== current.day) load()
    }
    const timer = setInterval(refreshDay, 15000)
    const protect = (event: BeforeUnloadEvent) => {
      if (lock.current) {
        event.preventDefault()
        event.returnValue = true
      }
    }
    window.addEventListener('beforeunload', protect)
    window.addEventListener('focus', refreshDay)
    window.addEventListener('hashchange', change)
    if (process.env.NODE_ENV === 'production') {
      const warn = () =>
        setOffline(
          'オフラインの準備ができません。HTTPS または localhost でオンライン中に再読み込みしてください。',
        )
      if ('serviceWorker' in navigator)
        navigator.serviceWorker
          .register(appPath + '/sw.js', { scope: appPath + '/', updateViaCache: 'none' })
          .then((reg) => {
            reg.installing?.addEventListener('statechange', (e) => {
              if ((e.target as ServiceWorker).state === 'redundant' && !reg.active) warn()
            })
          })
          .catch(warn)
      else warn()
    }
    return () => {
      live = false
      clearInterval(timer)
      window.removeEventListener('beforeunload', protect)
      window.removeEventListener('focus', refreshDay)
      window.removeEventListener('hashchange', change)
    }
  }, [])
  useEffect(() => {
    const t = setTimeout(() => notify(''), 2600)
    return () => clearTimeout(t)
  }, [toast])
  if (!snap)
    return (
      <div className="loading">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button onClick={() => location.reload()}>再試行</button>
          </>
        ) : (
          'Life Map を開いています…'
        )}
      </div>
    )
  const d = snap.data,
    today = todayIn(d),
    now = monday(today),
    week = getWeek(route, now)
  const [target, part] = route.split('/')
  const section = pages && (target === 'sync' || target === 'join') ? 'settings' : target
  async function save(mutate: (d: DB) => void, message = '保存しました', reset = false) {
    if (lock.current) return false
    lock.current = true
    setBusy(true)
    try {
      const next = await repository.commit(snap, mutate, week, { reset })
      clock.current = { db: next.data, day: todayIn(next.data) }
      setSnap(next)
      notify(message)
      return true
    } catch (e) {
      window.alert(
        '保存できませんでした。\n' + (e as Error).message + '\n入力内容と保存領域をご確認ください。',
      )
      return false
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <Context.Provider value={{ d, today, now, week, go, save, busy }}>
      <Replication
        s={snap}
        lock={lock}
        week={week}
        replace={(next) => {
          if (JSON.stringify(next.data) !== JSON.stringify(snap.data)) setReceived((n) => n + 1)
          clock.current = { db: next.data, day: todayIn(next.data) }
          setSnap(next)
        }}
      >
        <aside>
          <div className="brand">
            <span />
            Life Map
          </div>
          <nav>
            {nav.map(([key, title, Icon]) => (
              <a key={key} href={'#' + key} aria-current={section === key ? 'page' : undefined}>
                <Icon />
                {title}
              </a>
            ))}
          </nav>
          <SyncLink />
        </aside>
        <main>
          {pages && section !== 'settings' && <UpdateNotice />}
          {(error || offline) && <p role="alert">{error || offline}</p>}
          {section !== 'sync' && section !== 'join' && <ConflictNotice />}
          <div key={route + ':' + received + ':' + week}>
            {section === 'sync' || section === 'join' ? (
              <SyncPage ticket={section === 'join' ? part : undefined} />
            ) : section === 'map' ? (
              <MapPage />
            ) : section === 'goals' ? (
              <Goals initial={Number(part)} />
            ) : section === 'review' ? (
              <Reviews kind={part} />
            ) : section === 'settings' ? (
              <Settings />
            ) : (
              <Home />
            )}
          </div>
        </main>
        {(toast || busy) && (
          <div role="status" className="toast">
            {busy ? (
              '保存中…'
            ) : (
              <>
                <CheckCircle2 />
                {toast}
              </>
            )}
          </div>
        )}
      </Replication>
    </Context.Provider>
  )
}
