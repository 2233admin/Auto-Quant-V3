import { Button } from '../../components/ui'
import { useState } from 'react'
import { getJson, type ProjectResponse, type StrategyConversion, type StrategyLineage } from '../../api'
import { uiText, uiValue } from '../../i18n'
import { useOptionalActions } from '../../actions/ActionsContext'
import { ConvertStrategyDialog } from '../../actions/ConvertStrategyDialog'
import { Modal } from '../../shell/Modal'
import { deskConversion, nextDeskId } from './deskMandate'

type Load = { state: 'loading' } | { state: 'ready'; conversion: StrategyConversion } | { state: 'blocked'; reason: string }

/** Reads the source Factor's current `strategy.build` route and prefills it from this desk's mandate; any other route is the refusal Core gave. */
export async function loadDeskConversion(projectId: string, lineage: StrategyLineage): Promise<Exclude<Load, { state: 'loading' }>> {
  const source = lineage.sourceProjectId
  if (!source) return { state: 'blocked', reason: uiText('This strategy does not publish its mandate.') }
  try {
    const body = await getJson<ProjectResponse>(`/api/v1/project?id=${encodeURIComponent(source)}`)
    const route = body.projects[0]?.library?.factor?.buildStrategy
    if (route?.mode === 'convert' && route.conversion) return { state: 'ready', conversion: deskConversion(route.conversion, lineage.mandate, nextDeskId(projectId, [source])) }
    return { state: 'blocked', reason: route?.reason ?? uiText('No verified Factor-to-Portfolio route is published for this Project.') }
  } catch (e) { return { state: 'blocked', reason: e instanceof Error ? e.message : String(e) } }
}

/**
 * Change parameters -> new strategy: Core's `strategy.build` conversion of the source Factor, prefilled from this desk's
 * recorded mandate, into a new desk id. The dialog keeps its own two confirmations; this desk and its Runs are unchanged.
 */
export function ChangeParameters({ projectId, lineage }: { projectId: string; lineage: StrategyLineage }) {
  const actions = useOptionalActions()
  const bootstrap = actions?.state.mode === 'on' ? actions.state.bootstrap : null
  const [open, setOpen] = useState(false)
  const [load, setLoad] = useState<Load>({ state: 'loading' })
  const source = lineage.sourceProjectId
  const reason = !bootstrap ? uiText('Read-only session: actions are off.')
    : !source || !lineage.mandate?.portfolioPolicy ? uiText('This strategy does not publish its mandate.') : null
  const start = async () => {
    if (reason || !source) return
    setOpen(true); setLoad({ state: 'loading' })
    setLoad(await loadDeskConversion(projectId, lineage))
  }
  const title = uiText('Change parameters: new strategy')
  return <div className="strategy-build">
    <div><Button type="button" disabled={!!reason} onClick={() => void start()}>{uiText('Change parameters')}</Button></div>
    {reason && <p className="small muted strategy-reason" role="status">{reason}</p>}
    <Modal open={open} onClose={() => setOpen(false)} label={title} className="adialog">
      {load.state === 'ready' && bootstrap && source
        ? <ConvertStrategyDialog bootstrap={bootstrap} projectId={source} conversion={load.conversion} title={title}
            onClose={() => setOpen(false)} onDone={(href) => { setOpen(false); actions?.go(href) }} />
        : <div className="adialog-body"><header className="adialog-head"><h2>{title}</h2></header>
          <div className="adialog-scroll"><p role={load.state === 'blocked' ? 'alert' : 'status'}>{load.state === 'blocked' ? uiValue(load.reason) : uiText('Loading…')}</p></div>
          <footer className="adialog-foot"><Button type="button" onClick={() => setOpen(false)}>{uiText('Cancel')}</Button></footer></div>}
    </Modal>
  </div>
}
