import { Fragment, useEffect, useRef, useState } from 'react'
import type { TrialRef } from '../api'
import type { ActionsBootstrap } from '../actions/types'
import { TrialNote } from '../components/TrialCounter'
import { ActionRow, type ActionButton } from '../components/workbench'
import { uiTemplate, uiText, uiValue } from '../i18n'
import { analysisError, PreviewWindow } from './AnalysisParameters'
import {
  isTrialConfirmation, latestOnly, launchStudyVariant, previewMatches, reviewVariant, suggestVariantId, validVariantId, variantParams,
  type VariantChanges, type VariantLaunch, type VariantPreview, type VariantTrial,
} from './factorVariant'

export type ChangeLine = { label: string; from: string; to: string }
/** Core's `trial-gate.confirmation-required` refusal of a preview, and whether the researcher acknowledged it. */
export type TrialGate = { message: string; acknowledged: boolean }

/** The target family's gate facts from the preview, before the second confirmation. */
export function VariantTrialFacts({ trial }: { trial: VariantTrial }) {
  const others = trial.otherProjects ?? []
  return <TrialNote head={uiTemplate('Counted trial in the target family: {0}', [trial.nextTrial ?? '—'])}>
    <dl className="akv">
      <dt>{uiText('Trial family')}</dt><dd><span className="mono" translate="no">{trial.familyId ?? '—'}</span></dd>
      <dt>{uiText('Trials from other Projects')}</dt><dd><span className="mono">{trial.otherProjectTrials ?? '—'}</span>{others.length > 0 && <> · <span className="mono" translate="no">{others.join(', ')}</span></>}</dd>
    </dl>
    {trial.notice && <p className="small">{uiValue(trial.notice)}</p>}
  </TrialNote>
}

/** Core's refusal shown as written, blocking until the researcher acknowledges it. */
export function TrialGateNotice({ gate, onAcknowledge, disabled }: { gate: TrialGate; onAcknowledge: (acknowledged: boolean) => void; disabled?: boolean }) {
  return <div className="trial atrial idea-trial" role="alert" data-gate="confirmation-required">
    <p className="trial-head">{uiValue(gate.message)}</p>
    <label className="asecond"><input type="checkbox" checked={gate.acknowledged} disabled={disabled} onChange={e => onAcknowledge(e.target.checked)} />{uiText('I have read this and still want to spend the trial.')}</label>
  </div>
}

/** The footer's primary button for the dialog's state; Confirm needs a preview of the id in the field and the second confirmation. */
export function variantPrimary({ busy, idReason, gate, preview, id, second, onReview, onConfirm }: {
  busy: boolean; idReason: string | null; gate: TrialGate | null; preview: VariantPreview | null; id: string; second: boolean
  onReview: () => void; onConfirm: () => void
}): ActionButton {
  const label = uiText('Confirm and run')
  const again = uiText('Preview again')
  if (busy) return { label, disabled: true, disabledReason: uiText('Wait for the current action to finish.') }
  if (idReason) return { label: again, disabled: true, disabledReason: idReason }
  if (!previewMatches(preview, id)) {
    return gate && !gate.acknowledged ? { label: again, disabled: true, disabledReason: uiText('Acknowledge the repeated trial before previewing again.') } : { label: again, onClick: onReview }
  }
  return second ? { label, onClick: onConfirm } : { label, disabled: true, disabledReason: uiText('Acknowledge the trial before running.') }
}

/**
 * Preview and confirm `factor.variant` in one dialog. The first preview omits `confirmTrial`; Core's refusal for a
 * question another Project already tried is shown as written and, once acknowledged, previewed again with it. Only the
 * newest preview is kept, an edit clears it, and Confirm needs a preview of the id in the field. `trial` takes one
 * Session trial's frozen source instead of the editor's candidate; `changes` may then be left out.
 */
export function FactorVariantDialog({ b, projectId, study, session, changes, trial, taken, lines, onClose, onLaunched }: {
  b: ActionsBootstrap; projectId: string; study: string; session: string | null; changes?: VariantChanges; trial?: TrialRef | null
  taken?: readonly string[]; lines: ChangeLine[]; onClose: () => void; onLaunched: (launched: VariantLaunch) => void
}) {
  const [id, setId] = useState(() => suggestVariantId(projectId, changes ?? {}, taken))
  const [preview, setPreview] = useState<VariantPreview | null>(null)
  const [gate, setGate] = useState<TrialGate | null>(null)
  const [second, setSecond] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requests = useRef(latestOnly()).current
  const idReason = validVariantId(id, projectId) ? null : uiText('Choose a new Project id using lowercase letters, digits and dashes.')
  // Anything the preview was built from; a change drops the preview and the gate.
  const inputs = JSON.stringify([study, changes ?? null, session, trial ?? null])
  const reset = () => { requests.cancel(); setPreview(null); setGate(null); setSecond(false); setError(''); setBusy(false) }
  const review = async (target: string, confirmTrial: boolean) => {
    if (!validVariantId(target, projectId)) return
    const request = requests.begin()
    setBusy(true); setError(''); setPreview(null); setSecond(false)
    if (!confirmTrial) setGate(null)
    try {
      const answer = await reviewVariant(b, projectId, variantParams(study, target, changes, session, trial, confirmTrial), request.signal)
      if (!request.current()) return
      if (answer.kind === 'preview') setPreview(answer.preview)
      else setGate({ message: answer.message, acknowledged: false })
    } catch (e) { if (request.current()) setError(analysisError(e)) }
    finally { if (request.current()) setBusy(false) }
  }
  const reviewAgain = () => void review(id, !!gate?.acknowledged)
  // Acknowledging previews again with `confirmTrial`; withdrawing it drops that preview.
  const acknowledge = (acknowledged: boolean) => {
    if (!gate) return
    setGate({ ...gate, acknowledged })
    if (acknowledged) void review(id, true)
    else { requests.cancel(); setPreview(null); setSecond(false); setBusy(false) }
  }
  // Preview the generated id on open; closing the dialog drops whatever answer is still on its way.
  useEffect(() => { void review(id, false); return () => requests.cancel() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const shownInputs = useRef(inputs)
  useEffect(() => { if (shownInputs.current !== inputs) { shownInputs.current = inputs; reset() } }, [inputs]) // eslint-disable-line react-hooks/exhaustive-deps
  const confirm = async () => {
    if (!preview || !previewMatches(preview, id) || !second || busy) return
    setBusy(true); setError('')
    try { onLaunched(await launchStudyVariant(b, preview)) }
    catch (e) {
      setPreview(null); setSecond(false)
      // Another Project spent a trial in this family after the preview: acknowledge before previewing again.
      if (isTrialConfirmation(e)) setGate({ message: e.message, acknowledged: false })
      else setError(analysisError(e))
    } finally { setBusy(false) }
  }
  const primary = variantPrimary({ busy, idReason, gate, preview, id, second, onReview: reviewAgain, onConfirm: () => void confirm() })
  const shown = previewMatches(preview, id) ? preview : null
  return <div className="adialog-body">
    <header className="adialog-head"><h2>{uiText('Save as new study and run')}</h2><p className="small">{uiText('The frozen Study is not changed; a new Project gets these settings.')}</p></header>
    <div className="adialog-scroll">
      <label className="afield">{uiText('New Project id')}<input className="fe-input mono" value={id} maxLength={64} spellCheck={false} aria-invalid={idReason ? true : undefined}
        onChange={e => { setId(e.target.value); reset() }} onKeyDown={e => { if (e.key === 'Enter' && primary.onClick && !shown) { e.preventDefault(); reviewAgain() } }} /></label>
      <dl className="akv">{trial && <><dt>{uiText('Trial')}</dt><dd><span className="mono" translate="no" data-trial-session={trial.session}>{trial.run}</span></dd></>}{lines.map(l => <Fragment key={l.label}><dt>{l.label}</dt><dd><span className="mono" translate="no">{l.from}</span> → <span className="mono" translate="no">{l.to}</span></dd></Fragment>)}</dl>
      {gate && <TrialGateNotice gate={gate} disabled={busy} onAcknowledge={acknowledge} />}
      {busy && !shown && <p className="small muted" role="status">{uiText('Loading…')}</p>}
      {shown && <>
        {shown.trial && <VariantTrialFacts trial={shown.trial} />}
        <PreviewWindow result={shown} />
        <pre className="cmd mono" translate="no">{shown.display}</pre>
        <p className="small muted">{uiValue(shown.writes)}</p>
        <details><summary>{uiText('Command hash')}</summary><p className="mono small">{shown.commandHash}</p></details>
      </>}
      {error && <pre className="cmd small" role="alert">{error}</pre>}
    </div>
    {shown && <div className="adialog-pinned"><label className="asecond"><input type="checkbox" checked={second} onChange={e => setSecond(e.target.checked)} />{uiText('I understand this creates immutable evidence and counts the trial.')}</label></div>}
    <footer className="adialog-foot"><ActionRow primary={primary} secondary={[{ label: uiText('Cancel'), onClick: onClose }]} /></footer>
  </div>
}
