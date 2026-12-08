import type { ReactNode } from 'react'
import { uiTemplate, uiValue } from '../../i18n'
import { SectionBar } from '../../design/marks'
import { Info } from '../Info'
import { MetricTile, type MetricTileProps } from '../MetricTile'

export type MetricGroup = { heading: string; label?: string; info?: ReactNode; infoLabel?: string; tiles: MetricTileProps[] }
type Props = { groups: MetricGroup[]; hiddenNote?: ReactNode } | ({ label?: string; scope?: ReactNode; className?: string } & ({ tiles: MetricTileProps[] } | { children: ReactNode }))

export function MetricGrid(props: Props) {
  if ('groups' in props) return <div className="metric-groups">
    {props.groups.map(g => <div key={g.heading} className="metric-group">
      <SectionBar as="h3" icon="analysis" className="metric-heading">{uiValue(g.heading)}{g.info && <Info label={g.infoLabel ?? uiTemplate('About {0}', [g.heading])}>{g.info}</Info>}</SectionBar>
      <MetricGrid label={g.label ?? g.heading} tiles={g.tiles} />
    </div>)}
    {props.hiddenNote && <p className="metric-note faint small">{props.hiddenNote}</p>}
  </div>
  if ('tiles' in props && !props.tiles.length) return null
  return <>
    {props.scope && <p className="metric-scope">{uiValue(props.scope)}</p>}
    <dl className={`metric-grid ${props.className ?? ''}`.trimEnd()} aria-label={props.label} data-sign-area={'tiles' in props && props.tiles.some(t => t.signed) ? 'verdict-headline' : undefined}>
      {'tiles' in props ? props.tiles.map(t => <MetricTile key={t.label} {...t} />) : props.children}
    </dl>
  </>
}
