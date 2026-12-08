// Compare all theme/route/path/property keys, not stylesheet text or interned style IDs.
import { readFileSync } from 'node:fs'

const files = process.argv.slice(2)
if (files.length !== 2) throw new Error('Usage: node scripts/style-diff.mjs <before.json> <after.json>')
const [a, b] = files.map(file => JSON.parse(readFileSync(file, 'utf8')))
const keys = (a, b) => new Set([...Object.keys(a), ...Object.keys(b)])
let differences = 0
function difference(where, before, after) {
  console.log(`${where}: ${JSON.stringify(before) ?? '<missing>'} → ${JSON.stringify(after) ?? '<missing>'}`)
  differences++
}
if (a.language !== b.language) difference('language', a.language, b.language)
if (JSON.stringify(a.columns) !== JSON.stringify(b.columns)) throw new Error('Incompatible computed style columns')
for (const theme of keys(a.themes, b.themes)) {
  const left = a.themes[theme], right = b.themes[theme]
  if (!left || !right) { difference(theme, left && 'present', right && 'present'); continue }
  let count = 0, start = differences
  for (const route of keys(left, right)) {
    const old = left[route], next = right[route], at = `${theme} ${route}`
    if (!old || !next) { difference(at, old && 'present', next && 'present'); continue }
    if (old.destination !== next.destination) difference(`${at} destination`, old.destination, next.destination)
    const n = Object.keys(old.elements).length, m = Object.keys(next.elements).length
    if (n !== m) difference(`${at} element count`, n, m)
    count += n
    for (const path of keys(old.elements, next.elements)) {
      const x = old.styles[old.elements[path]], y = next.styles[next.elements[path]]
      if (!x || !y) { difference(`${at} ${path}`, x && 'present', y && 'present'); continue }
      a.columns.forEach((prop, i) => {
        if (x[i] !== y[i]) difference(`${at} ${path} ${prop}`, x[i], y[i])
      })
    }
  }
  console.log(`${theme}: ${Object.keys(left).length} routes, ${count} elements, ${differences - start} differences`)
}
console.log(`${differences} differences`)
process.exitCode = differences ? 1 : 0
