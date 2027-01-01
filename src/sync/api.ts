import { pages } from '../app/edition'
import { z } from 'zod'
import { Replica } from '../repositories/local'

export const mac = () => location.protocol === 'http:' && location.hostname === '127.0.0.1'
export async function call(r: Replica, action: string, data: object = {}) {
  if (pages) throw Error('GitHub Pages版では端末同期を利用できません。')
  const response = await fetch('/api/' + action, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + r.key },
    body: JSON.stringify({ workspace: r.workspace, device: { id: r.id, name: r.name }, ...data }),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
  })
  if (!response.ok) throw new ApiError(response.status)
  return response.json() as Promise<unknown>
}
export class ApiError extends Error {
  constructor(public status: number) {
    super(
      (
        {
          400: 'データの形式を確認できません。Macのサーバーとアプリを更新してください。',
          403: '端末の登録を確認してください。登録解除後は再ペアリングが必要です。',
          409: '別の更新がありました。再試行してください。',
          410: '招待が無効または期限切れです。QRコードを作り直してください。',
          422: '別のワークスペースです。この端末のデータをJSONで保存してから、空のブラウザで登録してください。',
          413: '同期可能なサイズを超えています。',
        } as Record<number, string>
      )[status] ?? 'Macの同期サーバーを確認してください。',
    )
  }
}
const peer = z.object({ name: z.string(), id: z.uuid(), confirmed: z.boolean() })
export const poll = z.object({
  head: z.string().nullable(),
  peers: peer.array(),
  request: z.object({ name: z.string(), id: z.uuid(), code: z.string() }).nullable(),
  packet: z.unknown().optional(),
})
export type Info = z.infer<typeof poll>
export const openResult = z.object({
  url: z.url(),
  fingerprint: z.string(),
  certificate: z.string(),
  expires: z.string(),
})
export const invite = z.object({ ticket: z.string(), expires: z.number() })
export const joined = z.object({ code: z.string(), workspace: z.uuid(), owner: z.string() })
export function apiMessage(e: unknown) {
  if (e instanceof z.ZodError) return '受信したデータの形式が不正です。同期を中断しました。'
  if (e instanceof TypeError || e instanceof DOMException) return '接続待ち・この端末に保存済み'
  return (e as Error).message
}
