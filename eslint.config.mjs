import ts from 'typescript-eslint'
export default [
  {ignores:['src/domain/portable/compiled.cjs']},
  ...ts.configs.recommended,
  { rules: { '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }] } },
]
