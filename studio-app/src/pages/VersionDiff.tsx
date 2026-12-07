import { useEffect, useMemo, useRef, useState } from 'react'
import { translate, useLanguage } from '../i18n'
import { endingNotes, foldUnchanged, lineDiff, rowKey, type DiffRow, type LineEnding } from './lineDiff'
import type { ExperimentSourceFile } from './factorVersionsData'

/** Rows drawn before "Show all" for one file, so a large added file does not flood the page. */
export const ROW_CAP = 400

const KIND = { modified: ['modified', '修改'], added: ['added', '新增'], deleted: ['deleted', '删除'], endings: ['line endings changed', '换行符改动'] } as const
const WITHHELD = {
  'too-large': ['One side is larger than the size this route sends, so no line diff is drawn.', '其中一侧超过此接口的发送上限，因此不绘制逐行差异。'],
  'over-budget': ['The files before this one used up the size this route sends at once, so this file is not drawn.', '此前的文件已用完此接口单次发送的总量，因此不绘制此文件。'],
  'not-utf8': ['One side is not UTF-8 text, so no line diff is drawn.', '其中一侧不是 UTF-8 文本，因此不绘制逐行差异。'],
} as const
const NOTE = {
  'final-newline-added': ['A final newline was added.', '文件末尾新增了换行符。'],
  'final-newline-removed': ['The final newline was removed.', '文件末尾的换行符被删除。'],
  'line-endings-changed': ['Line endings changed between CRLF and LF.', '换行符在 CRLF 与 LF 之间发生了变化。'],
} as const
const ENDING: Record<LineEnding, string> = { '\r\n': 'CRLF', '\n': 'LF', '\r': 'CR', '': '' }

/** One changed file: old and new line numbers, a +/− mark, unchanged runs folded and unfoldable in place. */
export function FileDiff({ file }: { file: ExperimentSourceFile }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const diff = useMemo(() => (file.withheld ? null : lineDiff(file.before ?? '', file.after ?? '')), [file])
  const rows = useMemo(() => (diff ? foldUnchanged(diff.lines) : []), [diff])
  const [open, setOpen] = useState<Set<number>>(() => new Set())
  const [all, setAll] = useState(false)
  // The control that reveals rows removes itself; focus moves to the first row it revealed instead of falling to the page.
  const [revealed, setRevealed] = useState<string | null>(null)
  const target = useRef<HTMLTableRowElement>(null)
  useEffect(() => {
    if (revealed) target.current?.focus()
  }, [revealed])
  const shown: { row: DiffRow; index: number }[] = rows.flatMap((row, index) => (row.kind === 'skip' && open.has(index) ? row.lines.map((line) => ({ row: line, index })) : [{ row, index }]))
  const capped = all ? shown : shown.slice(0, ROW_CAP)
  const notes = diff ? endingNotes(file.before ?? '', file.after ?? '', diff) : []
  const endingsOnly = file.kind === 'modified' && !!diff && diff.added === 0 && diff.removed === 0 && diff.endings > 0
  const kind = KIND[endingsOnly ? 'endings' : file.kind]
  const ending = (value: LineEnding) => ENDING[value] || tr('no newline', '无换行符')
  const focusProps = (key: string) => (key === revealed ? { ref: target, tabIndex: -1 } : {})
  return (
    <section className="vd-file" aria-label={tr(`Changes to ${file.path}`, `${file.path} 的改动`)}>
      <header className="vd-head">
        <span className="mono vd-path" translate="no">{file.path}</span>
        <span className="vd-kind small">{tr(kind[0], kind[1])}</span>
        {diff && (
          <span className="vd-count small mono">
            <span aria-hidden="true">+{diff.added} −{diff.removed}</span>
            <span className="sr-only">{tr(`${diff.added} lines added, ${diff.removed} lines removed`, `新增 ${diff.added} 行，删除 ${diff.removed} 行`)}</span>
            {diff.endings > 0 && <span>{tr(` · ${diff.endings} line endings changed`, ` · ${diff.endings} 行换行符改动`)}</span>}
          </span>
        )}
      </header>
      {file.withheld ? (
        <p className="small muted vd-note">{tr(WITHHELD[file.withheld][0], WITHHELD[file.withheld][1])}</p>
      ) : (
        <>
          {notes.map((note) => <p key={note} className="small muted vd-note">{tr(NOTE[note][0], NOTE[note][1])}</p>)}
          {diff && !diff.exact && <p className="small muted vd-note">{tr('The changed part is too long to match line by line, so it is shown as one removed block and one added block.', '改动部分过长，无法逐行匹配，因此以一个删除块和一个新增块展示。')}</p>}
          {rows.length === 0 ? (
            <p className="small muted vd-note">{tr('Both sides are empty.', '两侧均为空。')}</p>
          ) : (
            <div className="vd-scroll">
              <table className="vd-t" translate="no">
                <caption className="sr-only">{tr(`Line diff of ${file.path}: old line, new line, change, text`, `${file.path} 的逐行差异：旧行号、新行号、改动、内容`)}</caption>
                <tbody>
                  {capped.map(({ row, index }) => {
                    const key = rowKey(row, index)
                    return row.kind === 'skip' ? (
                      <tr key={key} className="vd-skip" {...focusProps(key)}>
                        <td colSpan={4}>
                          <button
                            type="button"
                            className="linklike small"
                            onClick={() => {
                              setOpen((prev) => new Set(prev).add(index))
                              setRevealed(rowKey(row.lines[0], index))
                            }}
                          >
                            {tr(`Show ${row.lines.length} unchanged lines`, `显示 ${row.lines.length} 行未改动内容`)}
                          </button>
                        </td>
                      </tr>
                    ) : (
                      <tr key={key} className={`vd-line vd-${row.kind}`} {...focusProps(key)}>
                        <td className="vd-no">{row.oldNo ?? ''}</td>
                        <td className="vd-no">{row.newNo ?? ''}</td>
                        <td className="vd-mark">
                          <span aria-hidden="true">{row.kind === 'add' ? '+' : row.kind === 'del' ? '−' : row.kind === 'eol' ? '↵' : ''}</span>
                          {row.kind !== 'same' && <span className="sr-only">{row.kind === 'add' ? tr('added', '新增') : row.kind === 'del' ? tr('removed', '删除') : tr('line ending changed', '换行符改动')}</span>}
                        </td>
                        <td className="vd-code">
                          {row.text}
                          {row.ending && <span className="vd-ending">{ending(row.ending.before)} → {ending(row.ending.after)}</span>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
          {shown.length > capped.length && (
            <button
              type="button"
              className="abtn abtn--quiet vd-all"
              onClick={() => {
                setAll(true)
                setRevealed(rowKey(shown[capped.length].row, shown[capped.length].index))
              }}
            >
              {tr(`Show all ${shown.length} rows (${shown.length - capped.length} more)`, `显示全部 ${shown.length} 行（另有 ${shown.length - capped.length} 行）`)}
            </button>
          )}
        </>
      )}
    </section>
  )
}
