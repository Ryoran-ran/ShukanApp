export const normalize = (value: string) => value.normalize('NFKC').replace(/\s+/g, '')
export const categoryName = (value: string) =>
  normalize(value) === '心・価値観' ? '精神・価値観' : normalize(value)
