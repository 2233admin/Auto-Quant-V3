import { uiTemplate, uiValue } from '../i18n'
import { Fragment, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import { useSlidingHighlight } from '../components/motion/useSlidingHighlight'
import '../components/motion/motion.css'

export type Col<T> = {
  id: string
  label: string
  /** Sort value; null sorts last in either direction. Without it the column is not sortable. */
  sort?: (row: T) => string | number | null
  render: (row: T) => ReactNode
  align?: 'r'
  /** First cell: rendered as the row header (the link that opens the row). */
  rowHeader?: boolean
  title?: string
  /** Extra class on the body cells and the header cell (for example a quiet id column). */
  className?: string
}

export type SortState = { id: string; dir: 1 | -1 }

/**
 * One flat table. Click a header button to sort (aria-sort); click anywhere on a row, or Enter on its link, to open it.
 * Sorting only orders published values.
 */
export function DataTable<T>({
  rows,
  cols,
  rowKey,
  href,
  go,
  initial,
  caption,
  selected,
  slideHover = false,
  className = '',
  edge,
  dayOf,
  after,
  sortCols,
}: {
  rows: T[]
  cols: Col<T>[]
  rowKey: (row: T) => string
  href?: (row: T) => string
  go?: (href: string) => void
  initial?: SortState
  caption: string
  selected?: (row: T) => boolean
  /** Hover wash that glides between rows instead of jumping. Off by default. */
  slideHover?: boolean
  className?: string
  /** Sign colour of a row's left edge marker and faint tint: the headline metric's sign, or 'muted' for a failed row. */
  edge?: (row: T) => 'positive' | 'negative' | 'muted' | undefined
  /** Day of a row; while sorted by the `started` column a thin divider row introduces each day. */
  dayOf?: (row: T) => string
  /** Rows kept after the sorted rows whatever the sort, for example an evaluation that has no Run yet. */
  after?: ReactNode
  /** Columns the active sort is looked up in, when some sortable columns may be hidden (default `cols`): hiding a
   *  column must not change the order the reader chose. */
  sortCols?: Col<T>[]
}) {
  const [sort, setSort] = useState<SortState | null>(initial ?? null)
  const wrap = useRef<HTMLDivElement>(null)
  useSlidingHighlight(wrap, { items: 'tbody tr', hover: slideHover })
  const sorted = useMemo(() => {
    const col = sort ? (sortCols ?? cols).find((c) => c.id === sort.id) : undefined
    if (!sort || !col?.sort) return rows
    const get = col.sort
    return [...rows].sort((a, b) => {
      const x = get(a)
      const y = get(b)
      if (x === null && y === null) return 0
      if (x === null) return 1
      if (y === null) return -1
      const d = typeof x === 'string' || typeof y === 'string' ? String(x).localeCompare(String(y)) : x - y
      return d * sort.dir
    })
  }, [rows, cols, sortCols, sort])

  const toggle = (id: string) => setSort((s) => (s?.id === id ? { id, dir: s.dir === 1 ? -1 : 1 } : { id, dir: -1 }))
  const open = (e: MouseEvent<HTMLTableRowElement>, row: T) => {
    if (!href || !go || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return
    if ((e.target as Element).closest('a, button, input, select, label')) return
    go(href(row))
  }

  return (
    <>
      <div className={`tablewrap lib-scroll${slideHover ? ' mo-hl mo-hl--overlay' : ''}`} ref={wrap} tabIndex={0} role="region" aria-label={uiTemplate("{0}, scrollable", [caption])}>
      <table className={`tbl lib-tbl${className ? ` ${className}` : ''}`}>
        <caption className="sr">{uiValue(caption)}</caption>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.id} scope="col" className={[c.align, c.className].filter(Boolean).join(' ') || undefined} title={c.title} aria-sort={sort?.id === c.id ? (sort.dir === 1 ? 'ascending' : 'descending') : c.sort ? 'none' : undefined}>
                {c.sort ? (
                  <button type="button" className="lib-sort" onClick={() => toggle(c.id)}>
                    {uiValue(c.label)}
                    <span aria-hidden="true">{sort?.id === c.id ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}</span>
                  </button>
                ) : (
                  c.label
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row, index) => {
            const day = dayOf && sort?.id === 'started' ? dayOf(row) : null
            const newDay = day !== null && (index === 0 || dayOf!(sorted[index - 1]) !== day)
            return (
              <Fragment key={rowKey(row)}>
                {newDay && <tr className="lib-day"><th scope="colgroup" colSpan={cols.length}>{uiTemplate('{0} · {1} Runs', [day, sorted.filter((r) => dayOf!(r) === day).length])}</th></tr>}
                <tr className={`${href ? 'is-open' : ''}${selected?.(row) ? ' is-picked' : ''}`} data-edge={edge?.(row)} onClick={(e) => open(e, row)}>
                  {cols.map((c) =>
                    c.rowHeader ? (
                      <th key={c.id} scope="row" className={c.align}>{c.render(row)}</th>
                    ) : (
                      <td key={c.id} className={[c.align === 'r' ? 'r num' : '', c.className ?? ''].filter(Boolean).join(' ') || undefined}>{c.render(row)}</td>
                    ),
                  )}
                </tr>
              </Fragment>
            )
          })}
          {after}
        </tbody>
      </table>
      </div>
    </>
  )
}
