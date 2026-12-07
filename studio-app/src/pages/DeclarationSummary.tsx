import type { CrossSectionDeclaration } from '../api'
import { uiTemplate, uiText } from '../i18n'

export const ruleLabels = {
  suspended: 'Suspended', 'special-treatment': 'Special treatment', 'limit-locked': 'Limit-locked (caller table)',
  'newly-listed': 'Newly listed', 'one-price-bar': 'One-price bars (high equals low)',
}
const tailPercent = { 100: '1%', 250: '2.5%', 500: '5%' }

/** The declaration accepted by Core, not the editable form or the command line. */
export function DeclarationSummary({ declaration: d }: { declaration: CrossSectionDeclaration }) {
  return <ul>
    {d.universe && <li>{uiText('Universe')}: {d.universe.name} · {d.universe.coverage === 'partial' ? uiText('Dataset holds a subset') : uiText('Dataset holds all members')} · {d.universe.membership === 'constant-in-window' ? uiText('Membership is constant in the window') : uiText('Membership changes in the window')}</li>}
    {d.exclude?.map(rule => <li key={rule}>{uiTemplate('Exclude: {0}', [rule === 'newly-listed'
      ? uiTemplate('Newly listed: minimum {0} calendar days', [d.min_listed_days]) : uiText(ruleLabels[rule])])}</li>)}
    {d.winsorize_tail_bps && <li>{uiText('Winsorize')}: {uiTemplate('{0} per side', [tailPercent[d.winsorize_tail_bps]])}</li>}
    {d.neutralize && <li>{uiText('Group demeaning')} · {uiTemplate('Label set: {0}', [d.neutralize.groups])}</li>}
  </ul>
}
