import type { ReactNode } from 'react'
import { uiTemplate, uiText, uiValue } from '../i18n'
import { Glyph } from '../design/icons'
import { formattedSignRole } from '../design/signConvention'
import type { MetricId } from '../metrics/catalogue'
import { CountUp } from '../motion/CountUp'
import { AnimatedValue } from './motion/AnimatedValue'
import { Info } from './Info'
import './evidence.css'

export type Tone = 'neutral' | 'caution' | 'weak'
export type MetricTileProps = {
  label: string; value: string; metric?: MetricId; info?: ReactNode; hint?: string; title?: string; definition?: string
  signed?: boolean; focal?: boolean; tone?: Tone; toneReason?: string; note?: ReactNode; delta?: string
}

/** The caller supplies the display value and whether sign has meaning for this figure. */
export function MetricTile({ label, value, metric, info, hint, title, definition, signed, focal, tone = 'neutral', toneReason, note, delta }: MetricTileProps) {
  const explanation = info ?? definition ?? hint
  return <div className="metric-tile" title={title ?? hint ?? definition}>
    <dt className="metric-label">
      {metric ? <Info metric={metric} label={label} extra={explanation} /> : explanation && <Info label={uiTemplate('{0}: definition', [uiValue(label)])}>{uiValue(explanation)}</Info>}
      <span>{uiValue(label)}</span>
    </dt>
    <dd className="metric-value" data-sign={signed ? formattedSignRole(value) : undefined}>{focal ? <CountUp value={value} /> : <AnimatedValue value={value} />}</dd>
    {(tone !== 'neutral' || note || delta) && <dd className="metric-context">
      {tone !== 'neutral' && <span><Glyph kind={tone === 'weak' ? 'error' : 'inconclusive'} signal={tone === 'weak'} /> {tone === 'weak' ? uiText('Weak') : uiText('Caution')}{toneReason && <> · {uiValue(toneReason)}</>}</span>}
      {note && <span>{uiValue(note)}</span>}{delta && <span className="mono">{delta}</span>}
    </dd>}
  </div>
}
