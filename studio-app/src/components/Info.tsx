import { IconButton } from './ui'
import { uiTemplate, uiText, uiValue } from '../i18n'
import { bi, metricEntry, type MetricId } from '../metrics/catalogue'
import { MetricDefinitions, MetricExplanation } from './MetricExplanation'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import './info.css'

type Content = { metric: MetricId; label?: string; extra?: ReactNode } | { metrics: MetricId[]; label: string } | { children: ReactNode; label: string }

/**
 * A "?" button (or another `glyph`) that opens a small popover holding the long-form text. Button plus region with
 * aria-expanded and aria-controls; Escape and a click outside close it. Used so a heading keeps one visible line and the
 * full text (and any field-name provenance) stays one click away.
 */
export function Info(props: Content & { align?: 'start' | 'end'; glyph?: string }) {
  const { align = 'start', glyph = '?' } = props
  const label = 'metric' in props ? uiTemplate('{0}: definition', [uiText(props.label ?? bi(metricEntry(props.metric).label))]) : props.label
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  const panel = useId()
  const body = useRef<HTMLSpanElement>(null)
  const [flip, setFlip] = useState(false)

  // Open toward the side that has room: if the popover would leave the viewport on the right, anchor it to the button's right edge.
  useLayoutEffect(() => {
    if (!open) {
      setFlip(false)
      return
    }
    const r = body.current?.getBoundingClientRect()
    if (r && align === 'start' && r.right > window.innerWidth - 8) setFlip(true)
  }, [open, align])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        root.current?.querySelector('button')?.focus()
      }
    }
    const onDown = (event: MouseEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [open])

  return (
    <span className="info" ref={root}>
      <IconButton className="info-btn" data-help={glyph === '?' || undefined} aria-expanded={open} aria-controls={panel} aria-label={uiValue(label)} onClick={() => setOpen((v) => !v)}>
        <span aria-hidden="true">{glyph}</span>
      </IconButton>
      <span id={panel} role="region" aria-label={label} className={`info-body info-body--${flip ? 'end' : align}`} hidden={!open} ref={body}>
        {'metric' in props ? <MetricExplanation id={props.metric} extra={props.extra} /> : 'metrics' in props ? <MetricDefinitions ids={props.metrics} /> : props.children}
      </span>
    </span>
  )
}
