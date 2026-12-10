import { useState } from 'react'
import { getJson, type ProjectResponse, type StrategyConversion, type StrategyLineage } from '../../api'
import { uiText, uiValue } from '../../i18n'
import { useOptionalActions } from '../../actions/ActionsContext'
import { ConvertStrategyDialog } from '../../actions/ConvertStrategyDialog'
import { loadForkTarget, type ForkTarget } from '../../actions/forkApi'
import type { MandateSeed } from '../../actions/strategyMandate'
import type { CatalogSession } from '../../actions/types'
import { Modal } from '../../shell/Modal'
import { deskConversion, forkSeed, nextDeskId } from './deskMandate'
import { factorCard } from '../../library/lanes'

type Load = { state: 'loading' } | { state: 'ready'; conversion: StrategyConversion } | { state: 'blocked'; reason: string }
type Build = Exclude<Load, { state: 'loading' }>

/** Reads the source Factor's current `strategy.build` route and prefills it from this desk's mandate; any other route is the refusal Core gave. */
export async function loadDeskConversion(projectId: string, lineage: StrategyLineage): Promise<Build> {
  const source = lineage.sourceProjectId
  if (!source) return { state: 'blocked', reason: uiText('This strategy does not publish its mandate.') }
  try {
    const body = await getJson<ProjectResponse>(`/api/v1/project?id=${encodeURIComponent(source)}`)
    const project = body.projects[0]
    const route = factorCard(project, project?.runs.find(r => r.id === lineage.sourceRunId)?.studyId)?.buildStrategy
    if (route?.mode === 'convert' && route.conversion) return { state: 'ready', conversion: deskConversion(route.conversion, lineage.mandate, nextDeskId(projectId, [source])) }
    return { state: 'blocked', reason: route?.reason ?? uiText('No verified Factor-to-Portfolio route is published for this Project.') }
  } catch (e) { return { state: 'blocked', reason: e instanceof Error ? e.message : String(e) } }
}

export type SourceKind = 'fork' | 'build'
/** The fork choice when the catalog lists `strategy.fork` for this desk. `reason` is the server's while it cannot run. */
export type ForkOption = { enabled: boolean; reason: string | null; sessions: CatalogSession[]; seed: MandateSeed | null }

/** Null when the catalog does not list the fork; otherwise enabled only with a Session the server marks available and a complete desk mandate. */
export function forkOption(target: ForkTarget | null, seed: MandateSeed | null): ForkOption | null {
  if (!target) return null
  const listed = target.available && target.sessions.some(s => s.available)
  const reason = !listed ? target.blockedBy ?? target.sessions.find(s => s.blockedBy)?.blockedBy ?? null
    : !seed ? uiText('This strategy does not publish its mandate.') : null
  return { enabled: listed && !!seed, reason, sessions: target.sessions, seed }
}

/** Fork from this strategy's current code (default when it can run) or build from the source Factor's code. */
export function SourceChoice({ option, build, kind, session, onKind, onSession }: {
  option: ForkOption; build: Build; kind: SourceKind; session: string; onKind: (kind: SourceKind) => void; onSession: (session: string) => void
}) {
  const buildReason = build.state === 'blocked' ? build.reason : null
  const open = option.sessions.filter(s => s.available)
  return <fieldset className="convert-source">
    <legend>{uiText('Code source')}</legend>
    <label><input type="radio" name="change-parameters-source" value="fork" checked={kind === 'fork'} disabled={!option.enabled} onChange={() => onKind('fork')} /> {uiText('This strategy\'s current code')}</label>
    {option.reason && <p className="small muted" data-reason="fork">{uiValue(option.reason)}</p>}
    {option.enabled && kind === 'fork' && (open.length > 1
      ? <label className="convert-field"><span>{uiText('Session')}</span><select className="mono" value={session} onChange={e => onSession(e.target.value)}>
        {option.sessions.map(s => <option key={s.session} value={s.session} disabled={!s.available} title={s.blockedBy ?? undefined}>{s.session}</option>)}</select></label>
      : <p className="small mono" translate="no">{session}</p>)}
    <label><input type="radio" name="change-parameters-source" value="build" checked={kind === 'build'} disabled={!!buildReason} onChange={() => onKind('build')} /> {uiText('The source factor\'s code')}</label>
    {buildReason && <p className="small muted" data-reason="build">{uiValue(buildReason)}</p>}
  </fieldset>
}

/**
 * Change parameters -> new strategy. When the catalog lists `strategy.fork` for this desk, the owner picks the code source:
 * this desk's Portfolio Session leader (`strategy.fork` on this desk) or the source Factor (`strategy.build` on the
 * source, prefilled from this desk's recorded mandate). Without a listed fork it is the source Factor route alone. Either
 * dialog keeps its own two confirmations; this desk and its Runs are unchanged.
 */
export function ChangeParameters({ projectId, lineage }: { projectId: string; lineage: StrategyLineage }) {
  const actions = useOptionalActions()
  const bootstrap = actions?.state.mode === 'on' ? actions.state.bootstrap : null
  const [open, setOpen] = useState(false)
  const [load, setLoad] = useState<{ build: Build; option: ForkOption | null } | null>(null)
  const [kind, setKind] = useState<SourceKind>('build')
  const [session, setSession] = useState('')
  const source = lineage.sourceProjectId
  const reason = !bootstrap ? uiText('Read-only session: actions are off.')
    : !source || !lineage.mandate?.portfolioPolicy ? uiText('This strategy does not publish its mandate.') : null
  const start = async () => {
    if (reason || !source || !bootstrap) return
    setOpen(true); setLoad(null)
    const [build, target] = await Promise.all([loadDeskConversion(projectId, lineage), loadForkTarget(bootstrap, projectId)])
    const option = forkOption(target, forkSeed(lineage.mandate, nextDeskId(projectId, [source])))
    setKind(option?.enabled ? 'fork' : 'build')
    setSession(option?.sessions.find(s => s.available)?.session ?? '')
    setLoad({ build, option })
  }
  const close = () => setOpen(false)
  const done = (href: string) => { setOpen(false); actions?.go(href) }
  const title = uiText('Change parameters: new strategy')
  const option = load?.option ?? null
  const choice = load && option && <SourceChoice option={option} build={load.build} kind={kind} session={session} onKind={setKind} onSession={setSession} />
  const body = !load || !bootstrap ? null
    : kind === 'fork' && option?.enabled && option.seed
      ? <ConvertStrategyDialog key="fork" bootstrap={bootstrap} projectId={projectId} fork={{ session, seed: option.seed, rlLaneSufficient: lineage.rlLaneSufficient !== false }} choice={choice} title={title}
          onClose={close} onDone={done} onLaunched={(jobId) => actions?.setActiveJobId(jobId)} />
      : kind === 'build' && load.build.state === 'ready' && source
        ? <ConvertStrategyDialog key="build" bootstrap={bootstrap} projectId={source} conversion={load.build.conversion} choice={choice} title={title} onClose={close} onDone={done} />
        : null
  return <div className="strategy-build">
    <div><button type="button" className="abtn" data-surface="change-parameters" disabled={!!reason} onClick={() => void start()}>{uiText('Change parameters')}</button></div>
    {reason && <p className="small muted strategy-reason" role="status">{reason}</p>}
    <Modal open={open} onClose={close} label={title} className="adialog">
      {body ?? <div className="adialog-body"><header className="adialog-head"><h2>{title}</h2></header>
        <div className="adialog-scroll">{choice || <p role={load?.build.state === 'blocked' ? 'alert' : 'status'}>{load?.build.state === 'blocked' ? uiValue(load.build.reason) : uiText('Loading…')}</p>}</div>
        <footer className="adialog-foot"><button type="button" className="abtn" onClick={close}>{uiText('Cancel')}</button></footer></div>}
    </Modal>
  </div>
}
