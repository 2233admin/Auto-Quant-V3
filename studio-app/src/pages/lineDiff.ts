/** A line diff of two published source texts, for display only: no dependency, no statistic. */

/** What ends a line: CRLF, LF, a lone CR at the end of the text, or nothing on a last line without a final newline. */
export type LineEnding = '\r\n' | '\n' | '\r' | ''
/** `eol` is a line whose text is unchanged but whose ending changed (CRLF and LF, or a final newline added or removed). */
export type DiffLine = { kind: 'same' | 'add' | 'del' | 'eol'; text: string; oldNo: number | null; newNo: number | null; ending?: { before: LineEnding; after: LineEnding } }
/** `skip` stands for a run of unchanged lines folded away; it keeps them so the reader can unfold it in place. */
export type DiffRow = DiffLine | { kind: 'skip'; lines: DiffLine[] }
export type LineDiff = { lines: DiffLine[]; added: number; removed: number; endings: number; exact: boolean }

/** Above this many cells the changed middle is shown as one removed block and one added block instead of a line-by-line match. */
export const MAX_LCS_CELLS = 2_000_000

/** Lines without their terminators, and each line's terminator; a final newline does not open an empty last line. */
function split(text: string): { lines: string[]; ends: LineEnding[] } {
  const lines: string[] = []
  const ends: LineEnding[] = []
  if (text === '') return { lines, ends }
  const parts = text.split('\n')
  const last = parts.pop() ?? ''
  for (const part of parts) {
    const crlf = part.endsWith('\r')
    lines.push(crlf ? part.slice(0, -1) : part)
    ends.push(crlf ? '\r\n' : '\n')
  }
  if (last !== '') {
    const cr = last.endsWith('\r')
    lines.push(cr ? last.slice(0, -1) : last)
    ends.push(cr ? '\r' : '')
  }
  return { lines, ends }
}

/** Lines without their terminators; a final newline does not open an empty last line. */
export function splitLines(text: string): string[] {
  return split(text).lines
}

/** Longest-common-subsequence line diff, after trimming the common head and tail. Lines are matched on their text; a changed ending marks the line `eol`. */
export function lineDiff(before: string, after: string): LineDiff {
  const { lines: a, ends: endsA } = split(before)
  const { lines: b, ends: endsB } = split(after)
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
  let added = 0
  let removed = 0
  let endings = 0
  for (const kind of ops) {
    if (kind === 'same') {
      const ending = { before: endsA[oldNo], after: endsB[newNo] }
      if (ending.before === ending.after) lines.push({ kind, text: b[newNo], oldNo: oldNo + 1, newNo: newNo + 1 })
      else { lines.push({ kind: 'eol', text: b[newNo], oldNo: oldNo + 1, newNo: newNo + 1, ending }); endings++ }
      oldNo++; newNo++
    }
    else if (kind === 'del') { lines.push({ kind, text: a[oldNo], oldNo: oldNo + 1, newNo: null }); oldNo++; removed++ }
    else { lines.push({ kind, text: b[newNo], oldNo: null, newNo: newNo + 1 }); newNo++; added++ }
  }
  return { lines, added, removed, endings, exact }
}

/** A stable identity for a drawn row, so revealing rows can hand focus to the first one revealed. */
export const rowKey = (row: DiffRow, index: number): string => (row.kind === 'skip' ? `s${index}` : `${row.oldNo ?? ''}:${row.newNo ?? ''}`)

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

export type EndingNote = 'final-newline-added' | 'final-newline-removed' | 'line-endings-changed'

/** What a reader cannot see in the line text itself: a changed final newline, or line endings changed between CRLF and LF on any line. */
export function endingNotes(before: string, after: string, diff: LineDiff = lineDiff(before, after)): EndingNote[] {
  const notes: EndingNote[] = []
  if (before !== '' && after !== '') {
    const was = before.endsWith('\n')
    const is = after.endsWith('\n')
    if (was !== is) notes.push(is ? 'final-newline-added' : 'final-newline-removed')
    const switched = diff.lines.some((l) => l.kind === 'eol' && l.ending !== undefined && l.ending.before !== '' && l.ending.after !== '')
    if (switched || before.includes('\r\n') !== after.includes('\r\n')) notes.push('line-endings-changed')
  }
  return notes
}
