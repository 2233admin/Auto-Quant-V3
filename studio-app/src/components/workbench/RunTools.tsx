import { ButtonLink } from '../ui'
import { uiText } from '../../i18n'
import { routeHref } from '../../route'
import './workbench.css'

/**
 * The analysis views of one Run, as a visible row on the Factor and Strategy workbenches: the price chart (whose side
 * panel holds the similar-window search), the feature space, Run comparison and, for a portfolio Run, the Strategy
 * report. Links only; every view reads the same immutable Run.
 */
export function RunTools({ projectId, runId, report }: { projectId: string; runId: string; report?: boolean }) {
  const chart = routeHref({ view: 'chart', id: projectId, run: runId })
  const tools = [
    { label: uiText('Price and signal'), href: chart },
    { label: uiText('Similar earlier windows'), href: chart },
    { label: uiText('Feature space'), href: routeHref({ view: 'features', id: projectId, run: runId }) },
    { label: uiText('Compare'), href: routeHref({ view: 'compare', id: projectId, a: runId }) },
    ...(report ? [{ label: uiText('Strategy report'), href: routeHref({ view: 'report', id: projectId, run: runId }) }] : []),
  ]
  return (
    <nav className="wb-tools" aria-label={uiText('Analyze this Run')}>
      <span className="wb-tools-label">{uiText('Analyze this Run')}</span>
      {tools.map((t) => <ButtonLink key={t.label} href={t.href}>{t.label}</ButtonLink>)}
    </nav>
  )
}
