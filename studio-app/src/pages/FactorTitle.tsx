import { Chip, IconButton } from '../components/ui'
import { PageHeader } from '../components/ui/PageHeader'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { analysisError } from './AnalysisParameters'
import { confirmDescribe, describeProblem, previewDescribe, type DescribeParams, type DescribePreview } from './factorVariant'
import type { ProjectSnapshot, RunRow } from '../api'
import { useActions } from '../actions/ActionsContext'
import { useManifestCheck } from '../components/DataCheck'
import { ActionRow } from '../components/workbench'
import { uiTemplate, uiText, uiValue } from '../i18n'
import { routeHref } from '../route'
import { Modal } from '../shell/Modal'
import './factorTitle.css'

const PENCIL = <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M11 2.5l2.5 2.5L5.5 13H3v-2.5z" /></svg>

type Field = 'name' | 'description'

/**
 * The factor page title: name and one-line description, each with a pencil when actions are on. Enter previews
 * `project.describe` and opens one compact confirm; Escape cancels. Without actions the title is plain text.
 */
export function FactorTitle({ project, busy = false, runStatus }: {
  project: Pick<ProjectSnapshot, 'id' | 'name' | 'description' | 'marketData'>; busy?: boolean; runStatus?: RunRow['status']
}) {
  const { id: projectId } = project
  const { state, jobRunning, jobFinished } = useActions()
  const bootstrap = state.mode === 'on' ? state.bootstrap : null
  const blocked = busy || jobRunning
  const [savedTitle, setSavedTitle] = useState<DescribeParams | null>(null)
  useEffect(() => setSavedTitle(null), [project.name, project.description])
  const { name, description } = savedTitle ?? project
  const { controls, result } = useManifestCheck(projectId, project.marketData)
  const errorId = useId()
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
    if (!bootstrap || working || blocked) return
    const params = next()
    const problem = describeProblem(params)
    if (problem) { setError(problem); return }
    if (params.name.trim() === name && params.description.trim() === description) { cancel(); return }
    setWorking(true); setError('')
    try { setPreview(await previewDescribe(bootstrap, projectId, params)) } catch (e) { setError(analysisError(e)) } finally { setWorking(false) }
  }
  const confirm = async () => {
    if (!bootstrap || !preview || working || blocked) return
    setWorking(true); setError('')
    try {
      const saved = await confirmDescribe(bootstrap, preview)
      setSavedTitle({ name: saved.name ?? preview.params.name, description: saved.description ?? preview.params.description })
      jobFinished()
      cancel()
    } catch (e) { setPreview(null); setError(analysisError(e)) } finally { setWorking(false) }
  }
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') { event.preventDefault(); void submit() }
    if (event.key === 'Escape') { event.preventDefault(); cancel() }
  }
  // A busy pencil stays focusable so its reason (the title) is reachable.
  const pencil = (field: Field) => bootstrap && !editing && <IconButton type="button" className="ft-pencil" aria-label={field === 'name' ? uiText('Rename') : uiText('Edit description')}
    title={blocked ? uiText('Wait for the current action to finish.') : field === 'name' ? uiText('Rename') : uiText('Edit description')} aria-disabled={blocked || undefined} onClick={blocked ? undefined : () => start(field)}>{PENCIL}</IconButton>
  const field = (kind: Field) => <input ref={input} className="ft-input" aria-label={kind === 'name' ? uiText('Project name') : uiText('Project description')} value={text} maxLength={kind === 'name' ? 120 : 500}
    aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} disabled={working} onChange={e => { setText(e.target.value); setError('') }} onKeyDown={onKey} />
  return <>
    <PageHeader back={{ href: routeHref({ view: 'factors' }), label: uiText('Back to Factors') }}
      title={editing === 'name' ? field('name') : <span translate="no" title={name}>{name}</span>} titleAction={pencil('name')}
      description={editing === 'description' ? field('description') : description ? <span translate="no" title={description}>{description}</span> : uiText('No description')}
      descriptionAction={<>{pencil('description')}{controls && <div className="data-check">{controls}</div>}</>}
      actions={<><Chip size="xs">{uiText('Factor')}</Chip>{runStatus && <Chip size="xs">{uiTemplate('Run {0}', [uiValue(runStatus)])}</Chip>}</>} />
    {result}
    {error && !preview && <p id={errorId} className="ft-error small" role="alert">{error}</p>}
    <Modal open={!!preview} onClose={() => { setPreview(null); input.current?.focus() }} label={uiText('Save name and description')} className="adialog ft-dialog">
      {preview && <div className="adialog-body">
        <header className="adialog-head"><h2>{uiText('Save name and description')}</h2></header>
        <div className="adialog-scroll"><dl className="set-kv">
          <dt>{uiText('Name')}</dt><dd translate="no">{preview.params.name}</dd>
          <dt>{uiText('Description')}</dt><dd translate="no">{preview.params.description || '—'}</dd>
        </dl></div>
        <footer className="adialog-foot"><ActionRow primary={working || blocked ? { label: uiText('Confirm and save'), disabled: true, disabledReason: uiText('Wait for the current action to finish.') } : { label: uiText('Confirm and save'), onClick: () => void confirm() }}
          secondary={[{ label: uiText('Cancel'), onClick: () => setPreview(null) }]} /></footer>
      </div>}
    </Modal>
  </>
}
