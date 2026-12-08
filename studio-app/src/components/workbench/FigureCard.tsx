import { Button, Chip } from '../ui'
import type { ComponentProps, ReactNode } from 'react'
import { ChartCard } from './ChartCard'
import { uiTemplate, uiText, uiValue } from '../../i18n'
import { Info } from '../Info'

type FigureProps = {
  title: string
  subtitle: string
  label: string
  caption: string
  development?: boolean
  /** A real download, never an inert export label. */
  exportAction?: { label: string; onClick: () => void }
}

/** The existing measured chart host plus the figure label. Subtitle and caption are reading help: they live in the title's "?" popover, never as visible prose. */
export function FigureCard({ subtitle, label, caption, development, exportAction, info, ...chart }: FigureProps & Omit<ComponentProps<typeof ChartCard>, 'subtitle' | 'footer'>) {
  return <ChartCard {...chart} info={<><p>{uiValue(subtitle)}</p><p>{uiValue(caption)}</p>{info}</>}
    subtitle={development ? <Chip size="xs" className="development-tag">{uiText('development')}</Chip> : undefined}
    footer={<FigureCaption label={label} exportAction={exportAction} />} />
}

function FigureCaption({ label, exportAction }: Pick<FigureProps, 'label' | 'exportAction'>) {
  return <figcaption className="figure-caption"><span className="figure-label">{uiValue(label)}</span>
    {exportAction && <Button variant="ghost" size="sm" className="wb-link figure-export" onClick={exportAction.onClick}>{exportAction.label}</Button>}
  </figcaption>
}

export type ComparisonRow = { label: string; baseline: number | null | undefined; subject: number | null | undefined }
/** Common absolute scale; glyphs disclose negative values, never a sign-coloured bar. */
export function ComparisonFigure({ title, subtitle, label, caption, rows, baselineLabel, subjectLabel, format }: FigureProps & {
  rows: ComparisonRow[]; baselineLabel: string; subjectLabel: string; format: (value: number | null | undefined) => string
}) {
  const finite = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v)
  const max = Math.max(...rows.flatMap(r => [r.baseline, r.subject]).filter(finite).map(Math.abs), 0.000001)
  const bar = (value: number | null | undefined, subject: boolean): ReactNode => <div className="comparison-row">
    <span className="comparison-name">{uiValue(subject ? subjectLabel : baselineLabel)}</span>
    <span className="comparison-track">{finite(value) && <span className={subject ? 'comparison-bar is-subject' : 'comparison-bar'} style={{ width: `${Math.abs(value) / max * 100}%` }} />}</span>
    <span className={subject ? 'type-value comparison-value is-subject' : 'type-value comparison-value'}>{finite(value) ? format(value) : uiText('Hidden')}</span>
  </div>
  return <figure className="comparison-figure"><header><h3>{uiValue(title)}<Info label={uiTemplate("{0}: how to read it", [uiValue(title)])}><p>{uiValue(caption)}</p></Info></h3><p>{uiValue(subtitle)}<Chip size="xs" className="development-tag">{uiText('development')}</Chip></p></header>
    <div className="comparison-body">{rows.map(r => <div className="comparison-group" key={r.label}><h4>{uiValue(r.label)}</h4>{bar(r.baseline, false)}{bar(r.subject, true)}</div>)}</div>
    <FigureCaption label={label} />
  </figure>
}
