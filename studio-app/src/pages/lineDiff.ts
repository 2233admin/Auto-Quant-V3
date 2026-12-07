/** A line diff of two published source texts, for display only: no dependency, no statistic. */

export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string; oldNo: number | null; newNo: number | null }
/** `skip` stands for a run of unchanged lines folded away; it keeps them so the reader can unfold it in place. */
export type DiffRow = DiffLine | { kind: 'skip'; lines: DiffLine[] }
export type LineDiff = { lines: DiffLine[]; added: number; removed: number; exact: boolean }

/** Above this many cells the changed middle is shown as one removed block and one added block instead of a line-by-line match. */
export const MAX_LCS_CELLS = 2_000_000

/** Lines without their terminators; a final newline does not open an empty last line. */
export function splitLines(text: string): string[] {
  if (text === '') return []
  const lines = text.split('\n')
  if (lines[lines.length - 1] === '') lines.pop()
  return lines.map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
}

/** Longest-common-subsequence line diff, after trimming the common head and tail. */
export function lineDiff(before: string, after: string): LineDiff {
  const a = splitLines(before)
  const b = splitLines(after)
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const ops: ('same' | 'add' | 'del')[] = Array(head).fill('same')
  const n = a.length - head - tail
  const m = b.length - head - tail
  const exact = n === 0 || m === 0 || (n + 1) * (m + 1) <= MAX_LCS_CELLS
  if (exact && n > 0 && m > 0) {
    const width = m + 1
    const table = new Uint32Array((n + 1) * width)
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i * width + j] = a[head + i] === b[head + j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1])
      }
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (a[head + i] === b[head + j]) { ops.push('same'); i++; j++ }
      else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) { ops.push('del'); i++ }
      else { ops.push('add'); j++ }
    }
    for (; i < n; i++) ops.push('del')
    for (; j < m; j++) ops.push('add')
  } else {
    for (let i = 0; i < n; i++) ops.push('del')
    for (let j = 0; j < m; j++) ops.push('add')
  }
  for (let k = 0; k < tail; k++) ops.push('same')
  const lines: DiffLine[] = []
  let oldNo = 0
  let newNo = 0
  for (const kind of ops) {
    if (kind === 'same') { lines.push({ kind, text: b[newNo], oldNo: oldNo + 1, newNo: newNo + 1 }); oldNo++; newNo++ }
    else if (kind === 'del') { lines.push({ kind, text: a[oldNo], oldNo: oldNo + 1, newNo: null }); oldNo++ }
    else { lines.push({ kind, text: b[newNo], oldNo: null, newNo: newNo + 1 }); newNo++ }
  }
  return { lines, added: ops.filter((k) => k === 'add').length, removed: ops.filter((k) => k === 'del').length, exact }
}

/** Fold every run of unchanged lines longer than `context` lines on each side of a change (the whole file when nothing changed). */
export function foldUnchanged(lines: DiffLine[], context = 3): DiffRow[] {
  const rows: DiffRow[] = []
  let start = 0
  while (start < lines.length) {
    if (lines[start].kind !== 'same') { rows.push(lines[start]); start++; continue }
    let end = start
    while (end < lines.length && lines[end].kind === 'same') end++
    const keepHead = start === 0 ? 0 : context
    const keepTail = end === lines.length ? 0 : context
    if (end - start > keepHead + keepTail + 1) {
      rows.push(...lines.slice(start, start + keepHead))
      rows.push({ kind: 'skip', lines: lines.slice(start + keepHead, end - keepTail) })
      rows.push(...lines.slice(end - keepTail, end))
    } else {
      rows.push(...lines.slice(start, end))
    }
    start = end
  }
  return rows
}

/** What a reader cannot see in the lines themselves: a changed final newline or changed line endings. */
export function endingNotes(before: string, after: string): ('final-newline-added' | 'final-newline-removed' | 'line-endings-changed')[] {
  const notes: ('final-newline-added' | 'final-newline-removed' | 'line-endings-changed')[] = []
  if (before !== '' && after !== '') {
    const was = before.endsWith('\n')
    const is = after.endsWith('\n')
    if (was !== is) notes.push(is ? 'final-newline-added' : 'final-newline-removed')
    if (before.includes('\r\n') !== after.includes('\r\n')) notes.push('line-endings-changed')
  }
  return notes
}
