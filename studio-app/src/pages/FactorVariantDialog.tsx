import { Fragment, useEffect, useRef, useState } from 'react'
import type { TrialRef } from '../api'
import type { ActionsBootstrap } from '../actions/types'
import { ActionRow, type ActionButton } from '../components/workbench'
import { uiText, uiValue } from '../i18n'
import { analysisError, PreviewWindow } from './AnalysisParameters'
import { launchStudyVariant, previewStudyVariant, suggestVariantId, validVariantId, variantParams, type VariantChanges, type VariantLaunch, type VariantPreview } from './factorVariant'

export type ChangeLine = { label: string; from: string; to: string }

/**
 * Preview and confirm `factor.variant` in one dialog. The generated target id is editable; an edited id is previewed
 * again before it can be confirmed, so the confirmed hash always belongs to the displayed id. `trial` takes one Session
 * trial's frozen source instead of the editor's candidate; `changes` may then be left out.
 */
export function FactorVariantDialog({ b, projectId, study, session, changes, trial, lines, onClose, onLaunched }: {
  b: ActionsBootstrap; projectId: string; study: string; session: string | null; changes?: VariantChanges; trial?: TrialRef | null
  lines: ChangeLine[]; onClose: () => void; onLaunched: (launched: VariantLaunch) => void
}) {
  const [id, setId] = useState(() => suggestVariantId(projectId, changes ?? {}))
  const [preview, setPreview] = useState<VariantPreview | null>(null)
  const [second, setSecond] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const started = useRef(false)
  const idReason = validVariantId(id, projectId) ? null : uiText('Choose a new Project id using lowercase letters, digits and dashes.')
  const review = async (target: string) => {
    if (!validVariantId(target, projectId)) return
    setBusy(true); setError(''); setPreview(null); setSecond(false)
    try { setPreview(await previewStudyVariant(b, projectId, variantParams(study, target, changes, session, trial))) }
    catch (e) { setError(analysisError(e)) } finally { setBusy(false) }
  }
  // Preview the generated id once on open; the ref keeps a development double-mount from sending a second preview.
  useEffect(() => { if (!started.current) { started.current = true; void review(id) } }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const confirm = async () => {
    if (!preview || !second || busy) return
    setBusy(true); setError('')
    try { onLaunched(await launchStudyVariant(b, preview)) }
    catch (e) { setPreview(null); setSecond(false); setError(analysisError(e)) } finally { setBusy(false) }
  }
  const label = uiText('Confirm and run')
  const primary: ActionButton = busy ? { label, disabled: true, disabledReason: uiText('Wait for the current action to finish.') }
    : idReason ? { label: uiText('Preview again'), disabled: true, disabledReason: idReason }
    : !preview ? { label: uiText('Preview again'), onClick: () => void review(id) }
    : !second ? { label, disabled: true, disabledReason: uiText('Acknowledge the trial before running.') }
    : { label, onClick: () => void confirm() }
  return <div className="adialog-body">
    <header className="adialog-head"><h2>{uiText('Save as new study and run')}</h2><p className="small">{uiText('The frozen Study is not changed; a new Project gets these settings.')}</p></header>
    <div className="adialog-scroll">
      <label className="afield">{uiText('New Project id')}<input className="fe-input mono" value={id} maxLength={64} spellCheck={false} aria-invalid={idReason ? true : undefined}
        onChange={e => { setId(e.target.value); setPreview(null); setSecond(false); setError('') }} onKeyDown={e => { if (e.key === 'Enter' && !preview && !idReason && !busy) { e.preventDefault(); void review(id) } }} /></label>
      <dl className="akv">{trial && <><dt>{uiText('Trial')}</dt><dd><span className="mono" translate="no" data-trial-session={trial.session}>{trial.run}</span></dd></>}{lines.map(l => <Fragment key={l.label}><dt>{l.label}</dt><dd><span className="mono" translate="no">{l.from}</span> → <span className="mono" translate="no">{l.to}</span></dd></Fragment>)}</dl>
      {busy && !preview && <p className="small muted" role="status">{uiText('Loading…')}</p>}
      {preview && <>
        {preview.trial?.notice && <p className="small">{uiValue(preview.trial.notice)}</p>}
        <PreviewWindow result={preview} />
        <pre className="cmd mono" translate="no">{preview.display}</pre>
        <p className="small muted">{uiValue(preview.writes)}</p>
        <details><summary>{uiText('Command hash')}</summary><p className="mono small">{preview.commandHash}</p></details>
      </>}
      {error && <pre className="cmd small" role="alert">{error}</pre>}
    </div>
    {preview && <div className="adialog-pinned"><label className="asecond"><input type="checkbox" checked={second} onChange={e => setSecond(e.target.checked)} />{uiText('I understand this creates immutable evidence and counts the trial.')}</label></div>}
    <footer className="adialog-foot"><ActionRow primary={primary} secondary={[{ label: uiText('Cancel'), onClick: onClose }]} /></footer>
  </div>
}
