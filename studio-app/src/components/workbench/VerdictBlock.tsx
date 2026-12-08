import { Info } from '../Info'
import { type MetricId } from '../MetricExplanation'
import { Button } from '../ui'
import { uiText, uiValue } from '../../i18n'
import { useId, useState, type ReactNode } from 'react'
import { Icon } from '../../design/icons'
import { CountUp } from '../../motion/CountUp'
import { formattedSignRole } from '../../design/signConvention'
import { Collapse } from '../motion/Collapse'
import type { VerdictReason, VerdictTone } from './VerdictBar'
import './workbench.css'

export type VerdictStat = { label: string; value: string; hint?: string; signed?: boolean; metric?: MetricId }

/** Published verdict, reasons and figures for the displayed split. */
export function VerdictBlock({ tone, word, clause, detail, reasons = [], focal, stats }: { tone: VerdictTone; word: string; clause: ReactNode; detail?: ReactNode; reasons?: VerdictReason[]; focal?: VerdictStat; stats: VerdictStat[] }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="verdict-block" data-tone={tone}>
      <div className="verd" role="status">
        <span className="vi" aria-hidden="true"><Icon name={tone === 'ok' ? 'check' : 'warn'} /></span>
        <div className="vt">
          <h2>{uiValue(word)}</h2>
          <p title={typeof clause === 'string' ? clause : undefined}>{clause}</p>
          <Button type="button" variant="ghost" size="sm" className="wb-link verd-more" aria-expanded={open} aria-controls={id} onClick={() => setOpen((v) => !v)}>{open ? uiText("Less") : uiText("More")}</Button>
        </div>
        <dl className="vn" aria-label={focal?.hint}>
          {focal && (
            <div className="big" data-sign-area="verdict-headline" title={focal.hint}>
              <dt>{uiValue(focal.label)}{focal.metric && <> <Info metric={focal.metric} label={uiValue(focal.label)} extra={focal.hint} align="end" /></>}</dt>
              <dd className="type-value-focal" data-sign={focal.signed ? formattedSignRole(focal.value) : undefined}><CountUp value={focal.value} /></dd>
            </div>
          )}
          {stats.map((s) => (
            <div key={s.label} title={s.hint}>
              <dt>{uiValue(s.label)}{s.metric && <> <Info metric={s.metric} label={uiValue(s.label)} extra={s.hint} align="end" /></>}</dt>
              <dd className="type-value-lg"><CountUp value={s.value} /></dd>
            </div>
          ))}
        </dl>
      </div>
      <Collapse open={open} id={id} className="wb-verdict-more">
        <p>{detail ?? clause}</p>
        {reasons.length > 0 && (
          <ul>
            {reasons.map((r, i) => (
              <li key={i}>
                <span className="reason-dot" aria-hidden="true" />
                <span>
                  {uiValue(r.text)}
                  {r.field && <span className="faint small mono"> {r.field}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Collapse>
    </div>
  )
}
