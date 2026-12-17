import { useEffect, useId, useState } from 'react'
import { uiTemplate, uiText } from '../i18n'
import { useOptionalActions } from '../actions/ActionsContext'
import { actionCall, ActionHttpError, errorCopy, type ErrorCopy } from '../actions/client'
import { previewAction } from '../actions/candidateApi'
import type { ActionsBootstrap } from '../actions/types'
import { Notice } from '../Notice'
import { Modal } from '../shell/Modal'
import '../actions/actions.css'

/**
 * Archive and restore of a Factor Project (`docs/STUDIO.md`, "Archive or restore a Factor Project"): preview, then confirm
 * with the unchanged hash, both confirmations and the Project id typed by the owner. Core only changes Studio's display
 * record; evidence and trial counts stay. The Workspace lists archived Projects in `archivedProjects`; older Cores
 * publish them only in the action catalog, as `project.restore` targets by id.
 */
export const ARCHIVE_ID = 'project.archive'
export const RESTORE_ID = 'project.restore'
export type ProjectActionId = typeof ARCHIVE_ID | typeof RESTORE_ID

export type ProjectActionPreview = {
  actionId: ProjectActionId; project: string; params: Record<string, unknown>; commandHash: string
  display: string; writes: string; requiresSecondConfirm: boolean; confirmationText?: string
  /** What the owner must type, as Core previews it; older Cores only echo `confirmationText`. */
  confirmation?: { kind: string; expected?: string } | null
}

/** The text Confirm waits for: Core's typed confirmation from the preview; older Cores' `confirmationText`, else the Project id. */
export function typedConfirmation(preview: ProjectActionPreview, project: string): string {
  const c = preview.confirmation
  if (c?.kind === 'typed' && typeof c.expected === 'string') return c.expected
  return preview.confirmationText ?? project
}
export type ProjectActionResult = { actionId: ProjectActionId; project: string; archived?: boolean }
export type ProjectActionRequest = { actionId: ProjectActionId; project: string; name: string | null }

export const previewProjectAction = (bootstrap: ActionsBootstrap, actionId: ProjectActionId, project: string, signal?: AbortSignal) =>
  previewAction<ProjectActionPreview>(bootstrap, actionId, project, {}, signal)

/** Sends back exactly what Core previewed; Core refuses a changed hash or any text other than the exact id. */
export const confirmProjectAction = (bootstrap: ActionsBootstrap, preview: ProjectActionPreview, typed: string) =>
  actionCall<ProjectActionResult>(bootstrap, 'POST', '/api/v1/actions', {
    actionId: preview.actionId, project: preview.project, params: preview.params,
    confirm: true, commandHash: preview.commandHash, secondConfirm: true, confirmationText: typed,
  })

type CatalogEntry = { id: string; targets?: { project: string; available?: boolean }[] }
/**
 * `archivable` and `restorable` map each Project Core offers to archive or restore to whether it is free (no running
 * job); the keys of `restorable` are the archived Projects older Cores list nowhere else.
 */
export type ArchiveCatalog =
  | { state: 'off' | 'loading' }
  | { state: 'error'; copy: ErrorCopy }
  | { state: 'ready'; archivable: Map<string, boolean>; restorable: Map<string, boolean> }

/** The archive and restore targets of the action catalog, reloaded whenever an action finishes. */
export function useArchiveCatalog(): ArchiveCatalog {
  const actions = useOptionalActions()
  const bootstrap = actions?.state.mode === 'on' ? actions.state.bootstrap : null
  const version = actions?.version ?? 0
  const [load, setLoad] = useState<ArchiveCatalog>({ state: 'loading' })
  useEffect(() => {
    if (!bootstrap) return
    const controller = new AbortController()
    actionCall<{ actions: CatalogEntry[] }>(bootstrap, 'GET', bootstrap.catalog, undefined, controller.signal)
      .then(catalog => {
        const targets = (id: string) => new Map((catalog.actions.find(a => a.id === id)?.targets ?? []).map(t => [t.project, t.available !== false]))
        setLoad({ state: 'ready', archivable: targets(ARCHIVE_ID), restorable: targets(RESTORE_ID) })
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setLoad({ state: 'error', copy: errorCopy(reason, 'load the available actions') }) })
    return () => controller.abort()
  }, [bootstrap, version])
  if (!actions || actions.state.mode === 'off') return { state: 'off' }
  if (actions.state.mode === 'loading') return { state: 'loading' }
  return load
}

/** Why the archive button of `project` is unavailable, or null. A catalog that could not load leaves the preview to decide. */
export function archiveBlocked(catalog: ArchiveCatalog, project: string): string | null {
  if (catalog.state === 'off') return uiText('Read-only session: actions are off.')
  if (catalog.state === 'loading') return uiText('Loading…')
  if (catalog.state !== 'ready') return null
  const free = catalog.archivable.get(project)
  if (free === undefined) return uiText('Studio does not offer archive for this Project.')
  return free ? null : uiText('This Project has a running job.')
}

/** Why Restore of `project` is unavailable, or null: the archive rules over the catalog's restore targets. */
export function restoreBlocked(catalog: ArchiveCatalog, project: string): string | null {
  if (catalog.state !== 'ready') return archiveBlocked(catalog, project)
  const free = catalog.restorable.get(project)
  if (free === undefined) return uiText('Studio does not offer restore for this Project.')
  return free ? null : uiText('This Project has a running job.')
}

/** Box-with-lid pictogram drawn on the 24-unit grid of the Studio icons. */
const ArchiveGlyph = () => <svg className="icon" width="14" height="14" viewBox="0 0 24 24" fill="currentColor" fillRule="evenodd" aria-hidden="true"><path d="M2 3h20v6H2z M4 10h16v11H4z M9 13h6v2H9z" /></svg>

/** Quiet icon button at a card's top right. A blocked button stays focusable and names its reason through `reasonId`. */
export function ArchiveButton({ name, blocked, reasonId, onArchive }: { name: string; blocked: string | null; reasonId: string; onArchive: () => void }) {
  return <button type="button" className="factor-card-archive" data-surface="archive-factor" aria-label={uiTemplate('Archive {0}', [name])} title={blocked ?? uiText('Archive')}
    aria-disabled={blocked ? true : undefined} aria-describedby={blocked ? reasonId : undefined} onClick={() => { if (!blocked) onArchive() }}><ArchiveGlyph /></button>
}

/** Restore of one archived Project; blocked, it stays focusable, names its reason through `reasonId` and does nothing on click, like Archive. */
export function RestoreButton({ name, blocked, reasonId, onRestore }: { name: string; blocked: string | null; reasonId: string; onRestore: () => void }) {
  return <button type="button" className="abtn abtn--quiet" data-surface="restore-factor" aria-label={uiTemplate('Restore {0}', [name])} title={blocked ?? undefined}
    aria-disabled={blocked ? true : undefined} aria-describedby={blocked ? reasonId : undefined} onClick={() => { if (!blocked) onRestore() }}>{uiText('Restore')}</button>
}

type PreviewState = { state: 'loading' } | { state: 'ready'; preview: ProjectActionPreview } | { state: 'error'; copy: ErrorCopy }

/** The preview and typed confirmation of one archive or restore. A stale preview is rebuilt and must be confirmed again. */
export function ProjectActionDialog({ bootstrap, request, onClose, onDone }: { bootstrap: ActionsBootstrap; request: ProjectActionRequest; onClose: () => void; onDone: (result: ProjectActionResult) => void }) {
  const archive = request.actionId === ARCHIVE_ID
  const doing = archive ? 'archive this Project' : 'restore this Project'
  const [preview, setPreview] = useState<PreviewState>({ state: 'loading' })
  const [typed, setTyped] = useState('')
  const [launch, setLaunch] = useState<{ state: 'idle' | 'busy' } | { state: 'error'; copy: ErrorCopy }>({ state: 'idle' })
  const [nonce, setNonce] = useState(0)
  const ids = { title: useId(), field: useId(), reason: useId() }
  useEffect(() => {
    const controller = new AbortController()
    setPreview({ state: 'loading' })
    previewProjectAction(bootstrap, request.actionId, request.project, controller.signal)
      .then(data => setPreview({ state: 'ready', preview: data }))
      .catch((reason: unknown) => { if (!controller.signal.aborted) setPreview({ state: 'error', copy: errorCopy(reason, doing) }) })
    return () => controller.abort()
  }, [bootstrap, request.actionId, request.project, doing, nonce])
  const ready = preview.state === 'ready' ? preview.preview : null
  const expected = ready ? typedConfirmation(ready, request.project) : request.project
  const matches = !!ready && typed === expected
  const reason = !ready ? uiText('Confirm unlocks after the command is shown.') : !matches ? uiText('Type the exact Project id to enable Confirm.') : ''
  const confirm = async () => {
    if (!ready || !matches) return
    setLaunch({ state: 'busy' })
    try { onDone(await confirmProjectAction(bootstrap, ready, typed)) }
    catch (error) {
      setLaunch({ state: 'error', copy: errorCopy(error, doing) })
      if (error instanceof ActionHttpError && error.kind === 'stale') setNonce(n => n + 1)
    }
  }
  return <form className="adialog-body" aria-labelledby={ids.title} onSubmit={e => { e.preventDefault(); void confirm() }}>
    <header className="adialog-head">
      <h2 id={ids.title}>{uiText(archive ? 'Archive factor' : 'Restore factor')}</h2>
      <p className="small muted">{uiText('Project: ')}<span translate="no">{request.name ?? request.project}</span></p>
    </header>
    <div className="adialog-scroll">
      <p className="small">{uiText(archive ? 'Hides the Project from Studio. Its Runs stay and still count as trials.' : 'Shows the Project in Studio again.')}</p>
      <section className="apreview" aria-live="polite" aria-busy={preview.state === 'loading'}>
        <h3>{uiText('The exact command')}</h3>
        {preview.state === 'loading' && <p className="small muted">{uiText('Checking preconditions and building the command…')}</p>}
        {preview.state === 'error' && <Notice kind="error" label={uiText('Error')} title={preview.copy.title} subtitle={preview.copy.detail} />}
        {ready && <>
          <pre className="cmd mono" translate="no">{ready.display}</pre>
          <dl className="kv akv">
            <dt>{uiText('Writes')}</dt><dd className="mono" translate="no">{ready.writes}</dd>
            <dt>{uiText('Command hash')}</dt><dd className="mono" translate="no">{ready.commandHash}</dd>
          </dl>
        </>}
      </section>
      {ready && <div className="afield">
        <label htmlFor={ids.field}>{uiText('Type the Project id to confirm')} <code translate="no">{expected}</code></label>
        <input id={ids.field} type="text" value={typed} autoComplete="off" spellCheck={false} onChange={e => setTyped(e.target.value)} />
      </div>}
    </div>
    <div className="adialog-pinned">{launch.state === 'error' && <Notice kind="error" label={uiText('Error')} title={launch.copy.title} subtitle={launch.copy.detail} />}</div>
    <footer className="adialog-foot">
      <span id={ids.reason} className="sr-only">{reason}</span>
      <button type="submit" className="abtn abtn--primary" disabled={!matches || launch.state === 'busy'} title={reason || undefined} aria-describedby={ids.reason}>
        {launch.state === 'busy' ? uiText('Working…') : uiText(archive ? 'Confirm archive' : 'Confirm restore')}
      </button>
      <button type="button" className="abtn" onClick={onClose}>{uiText('Cancel')}</button>
    </footer>
  </form>
}

/** The modal that hosts one request; nothing renders while actions are off. */
export function ProjectActionModal({ request, onClose, onDone }: { request: ProjectActionRequest | null; onClose: () => void; onDone: (result: ProjectActionResult) => void }) {
  const actions = useOptionalActions()
  const bootstrap = actions?.state.mode === 'on' ? actions.state.bootstrap : null
  return <Modal open={!!request && !!bootstrap} onClose={onClose} label={uiText(request?.actionId === RESTORE_ID ? 'Restore factor' : 'Archive factor')} className="adialog">
    {request && bootstrap && <ProjectActionDialog key={`${request.actionId}|${request.project}`} bootstrap={bootstrap} request={request} onClose={onClose} onDone={onDone} />}
  </Modal>
}
