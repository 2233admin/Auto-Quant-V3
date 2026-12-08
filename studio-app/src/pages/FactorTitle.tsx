import { ButtonLink, Chip, IconButton } from '../components/ui'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { analysisError } from './AnalysisParameters'
import { confirmDescribe, describeProblem, previewDescribe, type DescribeParams, type DescribePreview } from './factorVariant'
import type { MarketDataVerification } from '../api'
import type { ActionsBootstrap } from '../actions/types'
import { ManifestCheck } from '../components/DataCheck'
import { ActionRow } from '../components/workbench'
import { Icon } from '../design/icons'
import { PageMark } from '../design/marks'
import { uiText, uiValue } from '../i18n'
import { Modal } from '../shell/Modal'
import '../components/workbench/floating.css'
import './factorTitle.css'

const PENCIL = <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M11 2.5l2.5 2.5L5.5 13H3v-2.5z" /></svg>

type Field = 'name' | 'description'

/**
 * The factor page title: name and one-line description, each with a pencil when actions are on. Enter previews
 * `project.describe` and opens one compact confirm; Escape cancels. Without actions the title is plain text.
 */
export function FactorTitle({ projectId, name, description, backHref, bootstrap, busy = false, onSaved, marketData }: {
  projectId: string; name: string; description: string; backHref: string
  bootstrap: ActionsBootstrap | null; busy?: boolean; onSaved: (saved: DescribeParams) => void
  /** The Project's market-data verification; `recorded-manifest` adds the manifest-only tag and Verify bytes. */
  marketData?: MarketDataVerification | null
}) {
  const [editing, setEditing] = useState<Field | null>(null)
  const [text, setText] = useState('')
  const [preview, setPreview] = useState<DescribePreview | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (editing) input.current?.focus() }, [editing])
  const next = (): DescribeParams => editing === 'name' ? { name: text, description } : { name, description: text }
  const start = (field: Field) => { setEditing(field); setText(field === 'name' ? name : description); setError('') }
  const cancel = () => { setEditing(null); setPreview(null); setError('') }
  const submit = async () => {
    if (!bootstrap || working) return
    const params = next()
    const problem = describeProblem(params)
    if (problem) { setError(problem); return }
    if (params.name.trim() === name && params.description.trim() === description) { cancel(); return }
    setWorking(true); setError('')
    try { setPreview(await previewDescribe(bootstrap, projectId, params)) } catch (e) { setError(analysisError(e)) } finally { setWorking(false) }
  }
  const confirm = async () => {
    if (!bootstrap || !preview || working) return
    setWorking(true); setError('')
    try {
      const saved = await confirmDescribe(bootstrap, preview)
      onSaved({ name: saved.name ?? preview.params.name, description: saved.description ?? preview.params.description })
      cancel()
    } catch (e) { setPreview(null); setError(analysisError(e)) } finally { setWorking(false) }
  }
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') { event.preventDefault(); void submit() }
    if (event.key === 'Escape') { event.preventDefault(); cancel() }
  }
  // A busy pencil stays focusable so its reason (the title) is reachable.
  const pencil = (field: Field) => bootstrap && !editing && <IconButton type="button" className="ft-pencil" aria-label={field === 'name' ? uiText('Rename') : uiText('Edit description')}
    title={busy ? uiText('Wait for the current action to finish.') : field === 'name' ? uiText('Rename') : uiText('Edit description')} aria-disabled={busy || undefined} onClick={busy ? undefined : () => start(field)}>{PENCIL}</IconButton>
  const field = (kind: Field) => <input ref={input} className="ft-input" aria-label={kind === 'name' ? uiText('Project name') : uiText('Project description')} value={text} maxLength={kind === 'name' ? 120 : 500}
    aria-invalid={error ? true : undefined} title={error || undefined} disabled={working} onChange={e => { setText(e.target.value); setError('') }} onKeyDown={onKey} />
  return <header className="wb-title-card ft" data-measure="title">
    <ButtonLink size="sm" className="wb-title-back" href={backHref} aria-label={uiText('Back to Factors')}><Icon name="back" /></ButtonLink>
    <div className="wb-title-copy">
      <div className="ft-line">{editing === 'name' ? field('name') : <h1 translate="no">{name}</h1>}{pencil('name')}</div>
      <div className="ft-line">{editing === 'description' ? field('description') : <p title={description} translate="no" className={description ? undefined : 'ft-empty'}>{description || uiText('No description')}</p>}{pencil('description')}</div>
      {error && !preview && <p className="ft-error small" role="alert">{error}</p>}
      <ManifestCheck projectId={projectId} marketData={marketData} />
    </div>
    <PageMark kind="ruler" micro="FACTOR" />
    <Chip size="xs" className="wb-title-type">{uiValue('Factor')}</Chip>
    <Modal open={!!preview} onClose={() => { setPreview(null); input.current?.focus() }} label={uiText('Save name and description')} className="adialog ft-dialog">
      {preview && <div className="adialog-body">
        <header className="adialog-head"><h2>{uiText('Save name and description')}</h2></header>
        <div className="adialog-scroll"><dl className="set-kv">
          <dt>{uiText('Name')}</dt><dd translate="no">{preview.params.name}</dd>
          <dt>{uiText('Description')}</dt><dd translate="no">{preview.params.description || '—'}</dd>
        </dl></div>
        <footer className="adialog-foot"><ActionRow primary={working ? { label: uiText('Confirm and save'), disabled: true, disabledReason: uiText('Wait for the current action to finish.') } : { label: uiText('Confirm and save'), onClick: () => void confirm() }}
          secondary={[{ label: uiText('Cancel'), onClick: () => setPreview(null) }]} /></footer>
      </div>}
    </Modal>
  </header>
}
