import { Button } from '../ui'
import { PageHeader } from '../ui/PageHeader'
import { useState } from 'react'
import { uiText } from '../../i18n'
import { STATE_COPY as copy } from '../stateCopy'
import { Empty, Loading } from '../States'
import { Notice } from '../../Notice'
import { Verdict } from '../Verdict'
import { SignConventionSetting } from './SignConventionSetting'

/** Review-only kit catalogue, never a fabricated research result. */
export function StateCatalogue() {
  const [refreshed,setRefreshed] = useState(false)
  return <div><PageHeader title={uiText("State catalogue · component examples")} /><div className="state-catalogue">
    <section><Verdict variant="bar" tone="ok" word={copy.supported}>{uiText("Development evidence only.")}</Verdict></section>
    <section><Verdict variant="bar" tone="warn" word={copy.inconclusive}>{uiText("The evidence does not establish this claim.")}</Verdict></section>
    <section><Verdict variant="bar" tone="bad" word={copy.couldNotTest}>{uiText("The required protocol was unavailable.")}</Verdict></section>
    <section><h2>{copy.notTested}</h2><p>{uiText("Run study from the factor editor to produce evidence.")}</p></section>
    <section><h2>{copy.stale}</h2><p>{refreshed ? uiText('Example view refreshed.') : copy.staleReason}</p><Button onClick={() => setRefreshed(true)}>{copy.refresh}</Button></section>
    <section><h2>{copy.readOnly}</h2><SignConventionSetting readOnly /></section>
    <section><h2>{copy.hidden}</h2><p>{copy.hiddenReason}</p></section>
    <section><Empty><p>{uiText("Run a study to see a verdict.")}</p></Empty></section>
    <section><Loading /></section>
    <section><Notice kind="error" label={uiText("Error")} title={copy.error} subtitle={uiText("The example Workspace did not answer.")} /></section>
  </div></div>
}
