import { uiTemplate, uiText } from '../i18n'
import { useEffect, useId, useMemo, useState } from 'react'
import type { ProjectSnapshot } from '../api'
import { Notice } from '../Notice'
import { ActionHttpError, errorCopy, type ErrorCopy } from './client'
import { launchPreviewed, previewAction, START_ID } from './candidateApi'
import { isDraftRestart, launchRestart, type DraftRestart } from '../pages/factorVariant'
import { CopyButton } from './CopyButton'
import { FamilyDeclaration, relatedFamilies, type RelatedFamily } from './FamilyDeclaration'
import type { ActionsBootstrap, Preview } from './types'

type State =
  | { state: 'loading' }
  | { state: 'ready'; preview: Preview }
  | { state: 'error'; copy: ErrorCopy; families: RelatedFamily[] | null }

/** A stale Session's unsaved editor text that the fresh Session receives after its baseline (Core `prepare_draft`). */
export type StartDraft = Omit<DraftRestart, 'study'>

/**
 * Confirmation for session.start: the exact command, the current family trial count, and a second acknowledgment.
 * With `draft` the preview names the carried bytes and confirm sends the draft itself, not the preview's hash echo.
 */
export function StartSessionDialog({
  project,
  bootstrap,
  studyId,
  draft,
  onClose,
  onLaunched,
}: {
  project: ProjectSnapshot
  bootstrap: ActionsBootstrap
  studyId: string
  draft?: StartDraft
  onClose: () => void
  onLaunched: (jobId: string) => void
}) {
  // The dialog confirms exactly the inputs it previewed; a new draft text previews again.
  const inputs = useMemo<DraftRestart | { study: string }>(() => ({ study: studyId, ...draft }), [studyId, draft?.restartFrom, draft?.baseSha256, draft?.source])
  const [load, setLoad] = useState<State>({ state: 'loading' })
  const [second, setSecond] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<ErrorCopy | null>(null)
  const ids = { title: useId(), second: useId() }
  // Bumped after a trial-family declaration so the gate is asked again.
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    previewAction(bootstrap, START_ID, project.id, inputs, controller.signal)
      .then((preview) => setLoad({ state: 'ready', preview }))
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setLoad({ state: 'error', copy: errorCopy(reason, 'preview this command'), families: relatedFamilies(reason) })
      })
    return () => controller.abort()
  }, [bootstrap, project.id, inputs, attempt])

  const ready = load.state === 'ready' ? load.preview : null
  const trial = ready?.trial as unknown as { currentFamilyTrials?: number; notice?: string } | null | undefined
  const carried = draft && ready ? (ready.params as unknown as { sourceBytes?: number }).sourceBytes ?? new Blob([draft.source]).size : null
  const confirm = async () => {
    if (!ready) return
    setBusy(true)
    setFailure(null)
    try {
      const created = await (isDraftRestart(inputs) ? launchRestart(bootstrap, ready, inputs, second) : launchPreviewed(bootstrap, ready, second))
      onLaunched(created.jobId)
    } catch (reason) {
      setBusy(false)
      setFailure(errorCopy(reason instanceof ActionHttpError ? reason : reason, 'start the Session'))
    }
  }

  return (
    <form
      className="adialog-body"
      aria-labelledby={ids.title}
      onSubmit={(event) => {
        event.preventDefault()
        if (ready && second && !busy) void confirm()
      }}
    >
      <header className="adialog-head">
        <h2 id={ids.title}>{uiText("Start session")}</h2>
        <p className="small muted">{uiText("Project: ")}<span translate="no">{project.name}</span>{uiText(" · Study ")}<span className="mono" translate="no">{studyId}</span></p>
      </header>
      <div className="adialog-scroll">
        <section className="apreview" aria-live="polite" aria-busy={load.state === 'loading'}>
          {!(load.state === 'error' && load.families) && <h3>{uiText("The exact command")}</h3>}
          {load.state === 'loading' && <p className="small muted">{uiText("Checking preconditions and building the command…")}</p>}
          {load.state === 'error' && (load.families
            ? <FamilyDeclaration bootstrap={bootstrap} projectId={project.id} studyId={studyId} families={load.families} onDeclared={() => { setLoad({ state: 'loading' }); setAttempt((n) => n + 1) }} />
            : <Notice kind="error" label={uiText("Error")} title={load.copy.title} subtitle={load.copy.detail} />)}
          {ready && (
            <>
              <div className="cmdrow">
                <pre className="cmd mono" translate="no" tabIndex={0} aria-label={uiText("Command to run")}>{ready.display}</pre>
                <CopyButton text={ready.display} label={uiText("Copy command")} />
              </div>
              <dl className="kv akv">
                <dt>{uiText("Command hash")}</dt>
                <dd className="mono" translate="no">{ready.commandHash}</dd>
              </dl>
              {trial && (
                <div className="trial atrial" role="note">
                  <p className="trial-head">{uiText("The research family has ")}{trial.currentFamilyTrials ?? 0}{uiText(" counted source ")}{trial.currentFamilyTrials === 1 ? uiText("trial") : uiText("trials")}{uiText(" now.")}</p>
                  <p className="small">{trial.notice ? `${trial.notice[0].toUpperCase()}${trial.notice.slice(1)}.` : uiText("Starting a Session opens a trial family.")}</p>
                </div>
              )}
              {carried !== null && <p className="small">{uiTemplate('Draft carried to the new Session: {0} bytes', [carried])}</p>}
              <p className="small muted">{ready.writes}{uiText(" Time limit ")}{Math.round(ready.timeoutSeconds / 60)}{uiText(" minutes, then the process is stopped.")}</p>
            </>
          )}
        </section>
      </div>
      <div className="adialog-pinned">
        {failure && <Notice kind="error" label={uiText("Error")} title={failure.title} subtitle={failure.detail} />}
        {ready && (
          <div className="asecond">
            <input id={ids.second} type="checkbox" checked={second} onChange={(event) => setSecond(event.target.checked)} />
            <label htmlFor={ids.second}>{uiText("I understand this opens a Session and its trial family on Study ")}{studyId}.</label>
          </div>
        )}
      </div>
      <footer className="adialog-foot">
        <span id="confirm-reason" className="sr-only">{!ready ? uiText("Confirm unlocks after the command is shown.") : !second ? uiText("Tick the acknowledgment to enable Confirm.") : ''}</span><button type="submit" className="abtn abtn--primary" disabled={!ready || !second || busy} title={!ready ? uiText("Confirm unlocks after the command is shown.") : !second ? uiText("Tick the acknowledgment to enable Confirm.") : undefined} aria-describedby="confirm-reason">
          {busy ? uiText("Starting…") : uiText("Confirm and start")}
        </button>
        <button type="button" className="abtn" onClick={onClose}>{uiText("Cancel")}</button>
      </footer>
    </form>
  )
}
