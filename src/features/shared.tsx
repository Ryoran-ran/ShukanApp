import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  ReactNode,
  FormEvent,
  InputHTMLAttributes,
} from 'react'
import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { DB } from '../domain/model'
import { add, md, yearOf } from '../domain/dates'

type App = {
  d: DB
  today: string
  now: string
  week: string
  go: (route: string) => void
  save: (mutate: (d: DB) => void, message?: string, reset?: boolean) => Promise<boolean>
  busy: boolean
}
export const Context = createContext<App | null>(null)
export const useApp = () => useContext(Context)!
export type Close = { close: () => void }
export const val = (f: FormData, key: string) => String(f.get(key) ?? '').trim()
export const num = (f: FormData, key: string) => Number(val(f, key))
export function Field({ label, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label>
      {label}
      {props.required && <b className="req"> *</b>}
      <input
        {...props}
        pattern={
          props.pattern ??
          (props.required && (!props.type || props.type === 'text') ? '.*\\S.*' : undefined)
        }
      />
    </label>
  )
}
export function Area({
  name,
  label,
  value = '',
  required = false,
}: {
  name: string
  label: string
  value?: string
  required?: boolean
}) {
  return (
    <label>
      {label}
      {required && <b className="req"> *</b>}
      <textarea name={name} rows={2} defaultValue={value} required={required} />
    </label>
  )
}
export function Select({
  name,
  label,
  options,
  value,
  onChange,
  required = false,
}: {
  name: string
  label: string
  options: Record<string, string> | string[]
  value?: string
  onChange?: (s: string) => void
  required?: boolean
}) {
  return (
    <label>
      {label}
      {required && <b className="req"> *</b>}
      <select
        name={name}
        defaultValue={value}
        required={required}
        onChange={(e) => onChange?.(e.target.value)}
      >
        {(Array.isArray(options) ? options.map((x) => [x, x]) : Object.entries(options)).map(
          ([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ),
        )}
      </select>
    </label>
  )
}
export function Modal({ title, close, children }: { title: string; children: ReactNode } & Close) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
    >
      <div className="modalhead row">
        <h2>{title}</h2>
        <button className="icon" aria-label="閉じる" onClick={close}>
          <X />
        </button>
      </div>
      <div className="modalbody">{children}</div>
    </dialog>
  )
}
export function Form({
  children,
  submit,
  label = '保存する',
  close,
  danger = false,
  disabled = false,
}: {
  children: ReactNode
  submit: (f: FormData) => unknown
  label?: string
  close?: () => void
  danger?: boolean
  disabled?: boolean
}) {
  const { busy } = useApp()
  const [error, setError] = useState('')
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    try {
      setError('')
      const form = e.currentTarget
      const saved = await submit(new FormData(form))
      if (saved !== false) delete form.dataset.edited
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <form
      className="stack"
      onSubmit={send}
      onInput={(e) => {
        e.currentTarget.dataset.edited = 'yes'
      }}
    >
      {children}
      {error && <div role="alert">{error}</div>}
      <div className="actions">
        {close && (
          <button type="button" onClick={close}>
            キャンセル
          </button>
        )}
        <button className={danger ? 'danger' : 'primary'} disabled={busy || disabled}>
          {label}
        </button>
      </div>
    </form>
  )
}
export function Year({ year, set }: { year: number; set: (y: number) => void }) {
  return (
    <div className="switch">
      <button aria-label="前年" disabled={year <= 1000} onClick={() => set(year - 1)}>
        <ChevronLeft />
      </button>
      <strong>{year}年</strong>
      <button aria-label="翌年" disabled={year >= 9999} onClick={() => set(year + 1)}>
        <ChevronRight />
      </button>
    </div>
  )
}
export function WeekPicker({ review = false }: { review?: boolean }) {
  const { week, go, now } = useApp(),
    end = add(week, 6)
  const jump = (date: string) => go((review ? 'review/weekly/' : 'week/') + date)
  return (
    <div className="inline picker">
      <div className="switch">
        <button aria-label="前の週" onClick={() => jump(add(week, -7))}>
          <ChevronLeft />
        </button>
        <strong>
          {yearOf(week)}年{md(week)} 〜 {yearOf(end) !== yearOf(week) && yearOf(end) + '年'}
          {md(end)}
        </strong>
        <button aria-label="次の週" onClick={() => jump(add(week, 7))}>
          <ChevronRight />
        </button>
      </div>
      <button onClick={() => jump(now)}>今週</button>
    </div>
  )
}
