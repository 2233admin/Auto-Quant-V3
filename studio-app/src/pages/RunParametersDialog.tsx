import { Button } from '../components/ui'
import { useEffect, useState, type ReactNode } from 'react'
import { CANDIDATE_PATH } from '../actions/candidateApi'
import { ActionRow, FactChips, TabList, type Fact } from '../components/workbench'
import { uiTemplate, uiText, uiValue } from '../i18n'
import { Modal } from '../shell/Modal'
import '../actions/actions.css'

/** GET /api/v1/run-sources (docs/STUDIO.md): a Run's frozen candidate inventory, read-only, no action token. */
export const RUN_SOURCES_PATH = '/api/v1/run-sources'

/** `text` is null when Core withholds the file; `withheld` then names why. */
export type RunSourceFile = { path: string; sha256: string; size: number; text: string | null; withheld?: string }
export type RunSources = { project: string; run: string; files: RunSourceFile[] }
/** `absent`: the server has no such route (its generic 404), so the Code tab is hidden. */
export type RunSourcesLoad = { state: 'loading' } | { state: 'absent' } | { state: 'error'; code: string; message: string } | { state: 'ready'; sources: RunSources }

type Body = { ok?: boolean; data?: unknown; error?: { code?: string; message?: string } } & Record<string, unknown>

export async function getRunSources(project: string, run: string, signal?: AbortSignal): Promise<Exclude<RunSourcesLoad, { state: 'loading' }>> {
  const response = await fetch(`${RUN_SOURCES_PATH}?${new URLSearchParams({ project, run })}`, { signal, headers: { Accept: 'application/json' } })
  const body = /json/i.test(response.headers.get('Content-Type') ?? '') ? await response.json().catch(() => null) as Body | null : null
  // Core's own 404 is a JSON error; any other 404 is a server without this route.
  if (response.status === 404 && !body?.error) return { state: 'absent' }
  if (!response.ok) return { state: 'error', code: body?.error?.code ?? String(response.status), message: body?.error?.message ?? `${response.status} ${response.statusText}`.trim() }
  const data = (body?.ok === true && body.data ? body.data : body) as { project?: string; projectId?: string; run?: string; runId?: string; files?: unknown } | null
  if (!data || !Array.isArray(data.files)) return { state: 'error', code: 'run-sources.shape', message: 'The server answered without a file list.' }
  const files = (data.files as Partial<RunSourceFile>[]).filter(f => typeof f?.path === 'string').map(f => ({
    path: f.path as string, sha256: String(f.sha256 ?? ''), size: Number(f.size ?? 0), text: typeof f.text === 'string' ? f.text : null, ...(f.withheld ? { withheld: String(f.withheld) } : {}),
  }))
  return { state: 'ready', sources: { project: data.project ?? data.projectId ?? project, run: data.run ?? data.runId ?? run, files } }
}

const WITHHELD: Record<string, string> = {
  'too-large': 'Withheld: larger than 256 KiB.',
  'over-budget': 'Withheld: over the 1 MiB response budget.',
  'not-utf8': 'Withheld: not UTF-8 text.',
}
const withheldText = (reason: string | undefined) => (reason && WITHHELD[reason] ? uiText(WITHHELD[reason]) : uiTemplate('Withheld: {0}', [reason ?? '—']))

/** While the editor holds unsaved edits, Load into editor first arms ("Replace unsaved edits"); the second click replaces. */
export type ReplaceDraft = { armed: boolean; arm: () => void }

/**
 * The Run's frozen files, read-only. "Load into editor" puts the candidate's frozen text into the editor as an unsaved
 * draft (`onLoad`); it never saves and never runs. `loadReason` is why the editor cannot take it now; `replace` is set
 * while the editor's draft differs from its saved source.
 */
export function RunSourcesView({ load, onLoad, loadReason = null, replace = null }: { load: RunSourcesLoad; onLoad?: (source: string) => void; loadReason?: string | null; replace?: ReplaceDraft | null }) {
  if (load.state === 'absent') return null
  if (load.state === 'loading') return <p className="small muted" role="status">{uiText('Loading…')}</p>
  if (load.state === 'error') return <p className="sig small" role="alert" data-code={load.code}><span className="mono" translate="no">{load.code}</span> {uiValue(load.message)}</p>
  if (!load.sources.files.length) return <p className="small muted">{uiText('No source files')}</p>
  const label = replace?.armed ? uiText('Replace unsaved edits') : uiText('Load into editor')
  return <div className="run-sources">{load.sources.files.map(f => <section key={f.path} className="run-source" aria-label={f.path}>
    <p className="small"><span className="mono" translate="no">{f.path}</span> <span className="muted mono" translate="no">{uiTemplate('{0} bytes', [f.size])} · {f.sha256.slice(0, 12)}</span></p>
    {f.path === CANDIDATE_PATH && f.text !== null && onLoad && <ActionRow align="start" secondary={[loadReason ? { label, disabled: true, disabledReason: uiValue(loadReason) } : { label, onClick: () => (replace && !replace.armed ? replace.arm() : onLoad(f.text as string)) }]} />}
    {f.text !== null ? <pre className="cmd mono" translate="no" tabIndex={0}>{f.text}</pre> : <p className="small muted" data-withheld={f.withheld}>{withheldText(f.withheld)}</p>}
  </section>)}</div>
}

type Tab = 'run-parameters' | 'run-code'
/** The Code tab is shown once the route answered for this Run: its files, or Core's refusal. Absent or pending: hidden. */
export const hasCodeTab = (load: RunSourcesLoad | null) => !!load && (load.state === 'ready' || load.state === 'error')

/**
 * Whether opening the dialog fetches the Run's sources: nothing kept for this Run, a request that closing the dialog
 * aborted (still marked loading), or a network failure. The server's own answer is kept.
 */
export const needsSources = (kept: { key: string; load: RunSourcesLoad } | null, key: string) =>
  kept?.key !== key || kept.load.state === 'loading' || (kept.load.state === 'error' && kept.load.code === 'network')

/**
 * The shown Run's locked parameters and, where the server publishes them, its frozen source files. The Code tab exists
 * only when GET /api/v1/run-sources answers for this Run (files or Core's refusal). `dirty`: the editor holds unsaved edits.
 */
export function RunParametersDialog({ open, onClose, title, note, facts, projectId, runId, onLoad, loadReason, dirty = false }: {
  open: boolean; onClose: () => void; title: string; note?: ReactNode; facts: Fact[]; projectId: string; runId: string | null
  onLoad?: (source: string) => void; loadReason?: string | null; dirty?: boolean
}) {
  const [tab, setTab] = useState<Tab>('run-parameters')
  const [sources, setSources] = useState<{ key: string; load: RunSourcesLoad } | null>(null)
  const [armed, setArmed] = useState(false)
  const key = runId ? `${projectId}\n${runId}` : ''
  useEffect(() => { if (!open) setArmed(false) }, [open])
  useEffect(() => {
    if (!open || !runId || !needsSources(sources, key)) return
    const controller = new AbortController()
    setSources({ key, load: { state: 'loading' } })
    getRunSources(projectId, runId, controller.signal)
      .then(load => { if (!controller.signal.aborted) setSources({ key, load }) })
      .catch((e: unknown) => { if (!controller.signal.aborted) setSources({ key, load: { state: 'error', code: 'network', message: e instanceof Error ? e.message : String(e) } }) })
    return () => controller.abort()
  }, [open, projectId, runId]) // eslint-disable-line react-hooks/exhaustive-deps
  const load = sources?.key === key ? sources.load : null
  const code = hasCodeTab(load)
  const shown: Tab = code ? tab : 'run-parameters'
  return <Modal open={open} onClose={onClose} label={title} className="adialog">
    <div className="adialog-body">
      <header className="adialog-head">
        <h2>{title}</h2>
        {note && <p className="small muted">{uiValue(note)}</p>}
        {code && <TabList label={title} tabs={[{ id: 'run-parameters', label: uiText('Parameters') }, { id: 'run-code', label: uiText('Code') }]} active={shown} onSelect={setTab} />}
      </header>
      <div className="adialog-scroll" role={code ? 'tabpanel' : undefined} aria-labelledby={code ? `tab-${shown}` : undefined}>
        {shown === 'run-parameters' || !load
          ? <FactChips label={uiText('Read-only values')} locked facts={facts} compact={false} />
          : <RunSourcesView load={load} loadReason={loadReason} onLoad={onLoad && (text => { onLoad(text); onClose() })} replace={dirty ? { armed, arm: () => setArmed(true) } : null} />}
      </div>
      <footer className="adialog-foot"><Button type="button" onClick={onClose}>{uiText('Close')}</Button></footer>
    </div>
  </Modal>
}
