// Compile only the bundled, reviewed schema. Browser validation needs no eval or network.
import Ajv from 'ajv/dist/2020.js'
import formats from 'ajv-formats'
import standalone from 'ajv/dist/standalone/index.js'
import { readFileSync, writeFileSync } from 'node:fs'
const folder = 'src/domain/portable/'
const schema = JSON.parse(readFileSync(folder + 'import.schema.json', 'utf8'))
const ajv = new Ajv({
  code: { source: true },
  strictRequired: false,
  strictTypes: false,
  ownProperties: true,
})
formats(ajv, ['date'])
const validate = ajv.compile(schema)
writeFileSync(folder + 'compiled.cjs', standalone(ajv, validate))
