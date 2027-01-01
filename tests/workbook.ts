import { strToU8, zipSync } from 'fflate'
export function workbook(current = '小さな庭', macro = false) {
  const cols = [
    '分野',
    '考える\nヒント',
    '現在の状態',
    ...Array.from({ length: 10 }, (_, i) => 2027 + i + '年 ' + (20 + i) + '歳'),
    '2037年1月 30歳・理想像',
    'なぜそうなりたいか',
    '実現できたと判断する条件',
  ]
  const line = (n: number, values: string[]) =>
    '<row r="' +
    n +
    '">' +
    values
      .map(
        (v, i) =>
          '<c r="' +
          String.fromCharCode(66 + i) +
          n +
          '" t="inlineStr"><is><t>' +
          v +
          '</t><rPh><t>フリガナ</t></rPh></is></c>',
      )
      .join('') +
    '</row>'
  const xml =
    '<worksheet><sheetData>' +
    line(6, cols) +
    line(7, [
      '仕事',
      '園芸',
      current,
      '花を植える',
      ...Array(9).fill(''),
      '美しい庭',
      '景色',
      '花を見る',
    ]) +
    line(8, ['仕事', '散歩']) +
    '</sheetData></worksheet>'
  const bytes = zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'xl/workbook.xml': strToU8(
      '<workbook xmlns:r="urn:relationships"><sheets><sheet name="人生マップ" r:id="rId1"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    ),
    'xl/worksheets/sheet1.xml': strToU8(xml),
    ...(macro ? { 'xl/vbaProject.bin': strToU8('ignored') } : {}),
  })
  return {
    name: 'test.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from(bytes),
  }
}
