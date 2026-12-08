import { useId, useState, type ReactNode } from 'react'
import { Glyph } from '../design/icons'
import { uiText, uiValue } from '../i18n'
import { Button } from './ui'
import { Collapse } from './motion/Collapse'
import type { MetricTileProps } from './MetricTile'
import { MetricGrid } from './workbench/MetricGrid'
import './evidence.css'

export type VerdictTone = 'bad' | 'warn' | 'ok'
export type VerdictState = 'pass' | 'fail' | 'inconclusive'
export type VerdictReason = { tone: 'good' | 'bad' | 'info'; text: ReactNode; field?: string }
export type VerdictStat = Pick<MetricTileProps, 'label' | 'value' | 'hint' | 'metric' | 'signed'>
type Props = { word: string; reasons?: VerdictReason[]; detail?: ReactNode } & (
  { variant: 'band'; id: string; kicker: string; verdict: VerdictState } |
  { variant: 'bar'; tone: VerdictTone; children?: ReactNode } |
  { variant: 'block'; tone: VerdictTone; clause: ReactNode; focal?: VerdictStat; stats: VerdictStat[] }
)
const TONES = { pass: 'ok', fail: 'bad', inconclusive: 'warn' } as const
const GLYPHS = { ok: 'supported', bad: 'error', warn: 'inconclusive' } as const

/** Only lays out the caller's decision. Reasons and financial signs are independent of the verdict. */
export function Verdict(props: Props) {
  const [open, setOpen] = useState(false)
  const id = useId(), band = props.variant === 'band'
  const tone = band ? TONES[props.verdict] : props.tone
  const clause = band ? props.detail : props.variant === 'block' ? props.clause : props.children
  const reasons = !!props.reasons?.length && <ul className="verdict-reasons">{props.reasons.map((r, i) => <li key={i}>
    <Glyph kind={r.tone === 'good' ? 'supported' : r.tone === 'bad' ? 'error' : 'empty'} signal={r.tone === 'bad'} />
    <span>{uiValue(r.text)}{r.field && <span className="faint small mono"> {r.field}</span>}</span>
  </li>)}</ul>
  return <section className="evidence-verdict" data-variant={props.variant} data-tone={tone} aria-labelledby={band ? props.id : id}>
    {band && <p className="verdict-kicker">{props.kicker}</p>}
    <div className="verdict-summary" role={band ? undefined : 'status'}>
      <h2 className="verdict-word" id={band ? props.id : id}><Glyph kind={GLYPHS[tone]} signal={tone === 'bad'} /> {uiValue(props.word)}</h2>
      {clause && <p className="verdict-clause">{clause}</p>}
      {!band && <Button variant="ghost" size="sm" aria-expanded={open} aria-controls={`${id}-details`} onClick={() => setOpen(v => !v)}>{open ? uiText('Less') : uiText('More')}</Button>}
    </div>
    {props.variant === 'block' && <MetricGrid className="verdict-metrics" label={props.focal?.hint} tiles={props.focal ? [{ ...props.focal, focal: true }, ...props.stats] : props.stats} />}
    {band ? reasons : <Collapse open={open} id={`${id}-details`} className="verdict-details">
      {(props.detail ?? clause) && <p>{props.detail ?? clause}</p>}{reasons}
    </Collapse>}
  </section>
}
