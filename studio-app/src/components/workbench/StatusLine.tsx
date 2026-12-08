import { Button } from '../ui'
import { uiText, uiValue } from '../../i18n'
import type { ReactNode } from 'react'
import { Glyph, type GlyphKind } from '../../design/icons'
import '../../actions/actions.css'
import { AnimatedDetails } from '../motion/AnimatedDetails'
import { Progress } from '../motion/Progress'
import './workbench.css'

export type StatusState = 'idle' | 'running' | 'done' | 'failed'
const GLYPH: Record<StatusState, GlyphKind> = { idle: 'empty', running: 'running', done: 'supported', failed: 'error' }

/**
 * One slim status line: state glyph, text, percent bar (or an indeterminate one when `percent` is null while running),
 * elapsed, optional Cancel, and a `details` slot behind a disclosure (stages, command).
 */
export function StatusLine({
  state,
  text,
  percent,
  elapsed,
  onCancel,
  details,
}: {
  state: StatusState
  text: string
  /** 0-100, or null for "running but not measurable". Omit to hide the bar. */
  percent?: number | null
  elapsed?: string
  onCancel?: () => void
  details?: ReactNode
}) {
  const bar = (state === 'running' || state === 'done') && percent !== undefined
  const pct = percent ?? null
  return (
    <div className="wb-status" data-state={state}>
      <div className="wb-status-line" role="status" aria-live="polite">
        <Glyph kind={GLYPH[state]} signal={state === 'failed'} />
        <span className="wb-status-text" title={text}>{uiValue(text)}</span>
        {bar && <Progress value={pct} label={text} />}
        {bar && <span className="wb-status-pct mono">{pct === null ? '—' : `${pct}%`}</span>}
        {elapsed && <span className="wb-status-time mono faint">{elapsed}</span>}
        {onCancel && state === 'running' && (
          <Button type="button" variant="quiet" size="sm" onClick={onCancel}>{uiText("Cancel")}</Button>
        )}
      </div>
      {details && (
        <AnimatedDetails className="wb-status-more">
          <summary>{uiText("Stages and command")}</summary>
          {details}
        </AnimatedDetails>
      )}
    </div>
  )
}
