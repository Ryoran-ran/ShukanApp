import { categoryName, normalize as norm } from './portable/matching'
import { Unzip, UnzipInflate, strFromU8 } from 'fflate'
import { v5 } from 'uuid'
import { DB, ensure, put, stamp } from './model'

export const labels = {
  current: '現在の状態',
  ideal: '10年後の理想',
  reason: 'なぜそうなりたいか',
  success: '実現できたと判断する条件',
}
export type Values = Record<string, string>
export type Source = { row: number; category: string; hint: string; values: Values; cells: string[] }
export type Workbook = {
  filename: string
  hash: string
  baseYear: number
  age: number | null
  warnings: string[]
  rows: Source[]
}
const limit = 50 * 1024 * 1024
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
function directory(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const u16 = (p: number) => view.getUint16(p, true),
    u32 = (p: number) => view.getUint32(p, true)
  const invalid = 'ExcelファイルのZIP情報が破損しています。'
  let end = bytes.length - 22
  while (end >= Math.max(0, bytes.length - 65557) && u32(end) !== 0x06054b50) end--
  ensure(end >= 0 && u32(end) === 0x06054b50 && end + 22 + u16(end + 20) === bytes.length, invalid)
  const count = u16(end + 10)
  let offset = u32(end + 16),
    total = 0
  ensure(count <= 4096 && offset + u32(end + 12) === end, invalid)
  const map = new Map<string, { crc: number; size: number }>()
  for (let i = 0; i < count; i++) {
    ensure(u32(offset) === 0x02014b50 && !(u16(offset + 8) & 1), invalid)
    const nameLen = u16(offset + 28),
      start = offset + 46
    const name = strFromU8(bytes.subarray(start, start + nameLen))
    const size = u32(offset + 24)
    total += size
    ensure(total <= limit, '展開サイズが50MBを超えています。')
    ensure(!map.has(name) && u32(u32(offset + 42)) === 0x04034b50, invalid)
    map.set(name, { crc: u32(offset + 16), size })
    offset = start + nameLen + u16(offset + 30) + u16(offset + 32)
  }
  ensure(offset === end, invalid)
  return map
}
// Bound actual decompressed output, including discarded parts and ZIP data descriptors.
function unpack(bytes: Uint8Array) {
  const files = new Map<string, string>()
  const seen = new Set<string>()
  let total = 0,
    completed = 0,
    cells = 0
  ensure(
    bytes[0] === 80 && bytes[1] === 75 && bytes[2] === 3 && bytes[3] === 4,
    '暗号化されたファイルや旧形式は取り込めません。',
  )
  const index = directory(bytes)
  const zip = new Unzip((file) => {
    const expected = index.get(file.name)
    ensure(expected, 'ファイル構成が一致しません。')
    let crc = 0xffffffff,
      actual = 0
    ensure(
      !seen.has(file.name) && seen.size < 4096 && !/vbaProject|macrosheets/i.test(file.name),
      'マクロまたは不正なファイル構成です。',
    )
    seen.add(file.name)
    ensure((file.originalSize ?? 0) <= limit, '展開サイズが50MBを超えています。')
    const parts: Uint8Array[] = []
    const use =
      /^xl\/(worksheets\/[^/]+\.xml|_rels\/workbook\.xml.rels|workbook.xml|sharedStrings.xml)$|^\[Content_Types\].xml$/.test(
        file.name,
      )
    let size = 0
    file.ondata = (error, chunk, final) => {
      if (error) throw error
      total += chunk.length
      actual += chunk.length
      for (const byte of chunk) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8)
      ensure(total <= limit, '展開サイズが50MBを超えています。')
      if (use) {
        parts.push(chunk)
        size += chunk.length
      }
      if (final) {
        ensure(
          expected.size === actual && expected.crc === (crc ^ 0xffffffff) >>> 0,
          'ファイルが破損しています。',
        )
        completed++
        if (!use) return
        const all = new Uint8Array(size)
        let offset = 0
        for (const part of parts) {
          all.set(part, offset)
          offset += part.length
        }
        const xml = strFromU8(all)
        ensure(!/<!DOCTYPE|<!ENTITY/i.test(xml), '外部定義を含むXMLは取り込めません。')
        if (file.name.startsWith('xl/worksheets/')) {
          cells += xml.match(/<(?:\w+:)?c\b/g)?.length ?? 0
          ensure(cells <= 100000, '10万セルを超えています。')
        }
        files.set(file.name, xml)
      }
    }
    file.start()
  })
  zip.register(UnzipInflate)
  for (let i = 0; i < bytes.length; i += 4096)
    zip.push(bytes.subarray(i, i + 4096), i + 4096 >= bytes.length)
  ensure(
    completed === index.size &&
      completed === seen.size &&
      files.has('[Content_Types].xml') &&
      !/macroEnabled|vbaProject/i.test(files.get('[Content_Types].xml')!),
    'マクロ有効形式または破損したファイルです。',
  )
  return files
}
function parse(xml?: string) {
  ensure(xml, '必要なシート情報がありません。')
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  ensure(!doc.querySelector('parsererror'), 'Excel内部のXMLが壊れています。')
  return doc
}
const find = (root: Document | Element, key: string) => Array.from(root.getElementsByTagNameNS('*', key))
const rich = (node: Element) =>
  find(node, 't')
    .filter((t) => t.parentElement?.localName !== 'rPh')
    .map((t) => t.textContent)
    .join('')
export async function readExcel(file: File): Promise<Workbook> {
  ensure(
    /\.xlsx$/i.test(file.name) && file.size <= 10 * 1024 * 1024,
    '10MB以下の .xlsx ファイルを選んでください。',
  )
  const files = unpack(new Uint8Array(await file.arrayBuffer()))
  const book = parse(files.get('xl/workbook.xml'))
  const sheet = find(book, 'sheet').find((s) => norm(s.getAttribute('name') ?? '') === '人生マップ')
  ensure(sheet, '「人生マップ」シートが見つかりません。')
  const rid = Array.from(sheet.attributes).find((attr) => attr.localName === 'id')?.value
  const target = find(parse(files.get('xl/_rels/workbook.xml.rels')), 'Relationship')
    .find((r) => r.getAttribute('Id') === rid)
    ?.getAttribute('Target')
  ensure(target && /^(?:\/xl\/)?worksheets\/[^/]+\.xml$/.test(target), 'シートの場所が不正です。')
  const doc = parse(files.get(target.startsWith('/') ? target.slice(1) : 'xl/' + target))
  const shared = files.has('xl/sharedStrings.xml')
    ? find(parse(files.get('xl/sharedStrings.xml')), 'si').map(rich)
    : []
  const grid = new Map<number, Values>(),
    warnings: string[] = []
  for (const cell of find(doc, 'c')) {
    const address = cell.getAttribute('r') ?? ''
    const match = /^([A-Z]{1,3})(\d+)$/.exec(address)
    if (!match || +match[2] < 6) continue
    const n = +match[2],
      col = match[1]
    const type = cell.getAttribute('t')
    const value = find(cell, 'v')[0]?.textContent ?? ''
    if (find(cell, 'f').length || type === 'e')
      warnings.push(address + ' は数式またはエラーのため、保存された値のみ参照します。')
    const text =
      type === 'inlineStr' ? rich(cell) : type === 's' ? shared[+value] : type === 'e' ? '' : value
    ensure(typeof text === 'string', '共有文字列が不正です。')
    const row = grid.get(n) ?? {}
    row[col] = text
    grid.set(n, row)
  }
  const headers = grid.get(6)
  ensure(headers, '6行目に見出しが必要です。')
  const names = {
    category: '分野',
    hint: '考えるヒント',
    current: labels.current,
    reason: labels.reason,
    success: labels.success,
  }
  const columns: Values = {}
  const years: { col: string; year: number; age?: number; ideal: boolean }[] = []
  for (const [col, raw] of Object.entries(headers)) {
    const h = norm(raw)
    for (const [key, value] of Object.entries(names))
      if (h === value) {
        ensure(!columns[key], '見出しが重複しています。')
        columns[key] = col
      }
    const date = h.match(/(\d{4})年/),
      age = h.match(/(\d+)歳/)
    if (date)
      years.push({ col, year: +date[1], age: age ? +age[1] : undefined, ideal: h.includes('理想') })
  }
  for (const [key, text] of Object.entries(names))
    ensure(columns[key], '6行目に「' + text + '」が必要です。')
  years.sort((a, b) => a.year - b.year)
  const baseYear = years[0]?.year
  ensure(
    years.length === 11 && years.every((x, i) => x.year === baseYear + i && x.ideal === (i === 10)),
    '連続した10年分の節目と、その翌年の理想像の見出しを確認してください。',
  )
  let age = years[0].age ?? null
  if (age === null || years.some((x, i) => x.age !== undefined && x.age !== age! + i)) {
    age = null
    warnings.push('年齢の見出しが不足または不一致のため、年齢は設定しません。')
  }
  for (const y of years) columns[y.ideal ? 'ideal' : String(y.year)] = y.col
  const order = [
    'category',
    'hint',
    'current',
    ...years.slice(0, 10).map((x) => String(x.year)),
    'ideal',
    'reason',
    'success',
  ]
  if (order.map((k) => columns[k]).join('') !== 'BCDEFGHIJKLMNOPQ')
    warnings.push(
      '列の並び替えを検出しました。' +
        order
          .map(
            (k) => columns[k] + '列 ' + (names[k as keyof typeof names] ?? (k === 'ideal' ? '理想' : k)),
          )
          .join(' / '),
    )
  const rows: Source[] = []
  for (const [row, raw] of grid) {
    if (row <= 6) continue
    const category = raw[columns.category]?.trim(),
      hint = raw[columns.hint]?.trim()
    if (!category || !hint) {
      if (order.some((k) => raw[columns[k]]))
        warnings.push(row + '行目は分野またはヒントがないため対象外です。')
      continue
    }
    const values: Values = {}
    for (const key of order.slice(2)) values[key] = raw[columns[key]] ?? ''
    rows.push({ row, category, hint, values, cells: order.map((k) => columns[k] + row) })
  }
  ensure(rows.length, '取込可能な行がありません。')
  const canonical = JSON.stringify([
    order.map((k) => norm(headers[columns[k]])),
    rows.map((r) => [r.category, r.hint, r.values]),
  ])
  const hash = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical))),
    (b) => b.toString(16).padStart(2, '0'),
  ).join('')
  return { filename: file.name, hash, baseYear, age, warnings, rows }
}
export function existing(db: DB, row: Source) {
  const category = db.categories.find((c) => categoryName(c.name) === categoryName(row.category))
  const matches = db.visions.filter(
    (v) => v.categoryId === category?.id && norm(v.title) === norm(row.hint),
  )
  const mapped = db.imports
    .flatMap((b) => b.rows)
    .filter(
      (r) =>
        r.row === row.row &&
        categoryName(r.category) === categoryName(row.category) &&
        norm(r.hint) === norm(row.hint),
    )
    .at(-1)
  const jsonSource = db.bindings.find(
    (b) =>
      b.entity === 'visions' &&
      b.refs.excelRow === row.row &&
      categoryName(String(b.refs.excelCategory ?? row.category)) === categoryName(row.category) &&
      norm(String(b.source.title)) === norm(row.hint),
  )
  const fromJSON = db.visions.find((v) => v.id === jsonSource?.localId && v.categoryId === category?.id)
  const old =
    fromJSON ??
    db.visions.find((v) => v.id === mapped?.visionId && v.categoryId === category?.id) ??
    (matches.length === 1 ? matches[0] : undefined)
  const before: Values = {}
  if (old) {
    for (const key of Object.keys(labels)) before[key] = old[key as keyof typeof labels]
    for (const m of db.milestones) if (m.visionId === old.id) before[m.year] = m.description
  }
  return { old, before, ambiguous: !!matches.length && !old, fromJSON: !!fromJSON }
}
export function matchingGoal(db: DB, visionId: string, year: number, text: string) {
  const milestone = db.milestones.find((m) => m.visionId === visionId && m.year === year)
  return db.goals.filter(
    (g) =>
      g.visionId === visionId &&
      g.year === year &&
      (norm(g.title) === norm(text) ||
        (milestone &&
          (g.milestoneId === milestone.id ||
            db.goalLinks.some((l) => l.goalId === g.id && l.milestoneId === milestone.id)))),
  )
}
export function applyExcel(db: DB, book: Workbook, f: FormData) {
  ensure(!db.imports.some((i) => i.hash === book.hash), 'この内容は取込済みです。')
  const id = v5(book.hash, db.settings.id)
  const rows: DB['imports'][number]['rows'] = []
  const selection = book.rows.map((row) => ({ ...row, ...existing(db, row) }))
  for (const { row, category, hint, values, cells, old } of selection) {
    const mode = f.get('mode' + row)
    if (!mode || mode === 'skip') continue
    let c = db.categories.find((c) => categoryName(c.name) === categoryName(category))
    if (!c) {
      c = {
        ...stamp(),
        id: v5('category:' + categoryName(category), db.settings.id),
        name: category,
        archivedAt: null,
      }
      db.categories.push(c)
    }
    const copy = mode === 'new' || !old
    const vision = copy
      ? {
          ...stamp(),
          id: v5('vision:' + row, id),
          categoryId: c.id,
          title: hint,
          current: '',
          reason: '',
          success: '',
          ideal: '',
          archivedAt: null,
        }
      : old
    for (const [key, value] of Object.entries(values)) {
      if (!copy && (mode !== 'update' || !f.has(row + ':' + key))) continue
      if (!value && !f.has('clear' + row)) continue
      if (key in labels) vision[key as keyof typeof labels] = value
      else {
        const m = db.milestones.find((m) => m.visionId === vision.id && m.year === +key)
        if (value || m)
          put(db.milestones, {
            ...m,
            ...stamp(m),
            id: m?.id ?? v5('year:' + key, vision.id),
            visionId: vision.id,
            year: +key,
            description: value,
          })
      }
    }
    if (!copy && mode === 'update') Object.assign(vision, stamp(vision))
    put(db.visions, vision)
    let draftId = null
    if (f.has('draft' + row) && values[book.baseYear].trim()) {
      const matching = matchingGoal(db, vision.id, book.baseYear, values[book.baseYear])
      if (matching.length && f.get('draftMode' + row) !== 'new') {
        ensure(
          matching.length === 1 && f.get('draftMode' + row) === 'reuse',
          '年間目標の重複候補を確認してください。',
        )
        draftId = matching[0].id
      } else {
        draftId = v5('goal:' + row, id)
        db.goals.push({
          ...stamp(),
          id: draftId,
          visionId: vision.id,
          categoryId: c.id,
          milestoneId:
            db.milestones.find(
              (m) =>
                m.visionId === vision.id &&
                m.year === book.baseYear &&
                m.description === values[book.baseYear],
            )?.id ?? null,
          year: book.baseYear,
          title: values[book.baseYear],
          reason: vision.reason,
          status: 'draft',
          priority: '',
          due: null,
          notes: '',
        })
      }
    }
    rows.push({ row, category, hint, cells, visionId: vision.id, draftId })
  }
  ensure(rows.length, '取り込む行を選んでください。')
  if (f.has('settings'))
    Object.assign(db.settings, stamp(db.settings), {
      baseYear: book.baseYear,
      age: book.age ?? (db.settings.baseYear === book.baseYear ? db.settings.age : null),
    })
  db.imports.push({
    ...stamp(),
    id,
    hash: book.hash,
    baseYear: book.baseYear,
    format: 'timeline-v1',
    filename: book.filename,
    warnings: book.warnings,
    rows,
  })
}
