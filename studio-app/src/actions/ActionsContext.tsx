import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { WorkspaceSummary } from '../api'
import { JobPanel } from './JobPanel'
import { readJobHash, writeJobHash } from './jobHash'
import type { ActionsBootstrap } from './types'

export const ACTIONS_OFF_COPY = 'Read-only session: actions are off. Start Studio with --allow-actions'

export type ActionsState =
  /** The Workspace summary has not arrived, so nothing is known yet. */
  | { mode: 'loading' }
  /** The server did not advertise actions: Studio is read-only. */
  | { mode: 'off' }
  | { mode: 'on'; bootstrap: ActionsBootstrap }

export type ActionsApi = {
  state: ActionsState
  activeJobId: string | null
  /** The job in the panel has not reached a terminal status yet. An open panel on a finished job is not a running job. */
  jobRunning: boolean
  /** Open the job panel on this job; null closes it. Persisted in the URL hash. */
  setActiveJobId: (id: string | null) => void
  /** Bumped whenever a job finishes, so catalogs and Project data reload. */
  version: number
  jobFinished: (jobId?: string) => void
  go: (href: string) => void
  /** A page that shows job progress inline (the Factor workbench) asks for the floating job dock to stay hidden. */
  hideDock: (hide: boolean) => void
  /** A host (OpenAlice) launched this Studio; pages offer no hand-off to the host they already sit in. */
  hosted: boolean
}

const Context = createContext<ActionsApi | null>(null)

export const useOptionalActions = () => useContext(Context)

/** True inside a host-launched Studio; false with no provider (a page rendered on its own). */
export function useHosted(): boolean {
  return useContext(Context)?.hosted ?? false
}

export function useActions(): ActionsApi {
  const value = useContext(Context)
  if (!value) throw new Error('useActions needs an ActionsProvider')
  return value
}

/**
 * Reads `actions` from the Workspace bootstrap (absent means disabled: the server never sends it
 * without --allow-actions), owns the active job id and renders the job panel once for the whole app.
 */
export function ActionsProvider({
  workspace,
  routeKey,
  go,
  refresh,
  children,
}: {
  workspace: WorkspaceSummary | null
  routeKey: string
  go: (href: string) => void
  refresh: () => void
  children: ReactNode
}) {
  const [activeJobId, setActive] = useState<string | null>(() => readJobHash())
  const [version, setVersion] = useState(0)
  const [finishedJobId, setFinishedJobId] = useState<string | null>(null)
  const [dockHidden, setDockHidden] = useState(0)
  const hideDock = useCallback((hide: boolean) => setDockHidden((n) => Math.max(0, n + (hide ? 1 : -1))), [])

  // Every Workspace refresh is a new object. Keep the bootstrap identity while its fields are
  // unchanged, or each refresh aborts and restarts every request keyed on it (the catalog among them).
  const actions = workspace?.actions
  const hasWorkspace = workspace !== null
  const bootstrapKey = actions ? [actions.enabled, actions.token, actions.tokenHeader, actions.catalog].join('\n') : null
  const state = useMemo<ActionsState>(() => {
    if (!hasWorkspace) return { mode: 'loading' }
    return actions?.enabled && actions.token ? { mode: 'on', bootstrap: actions } : { mode: 'off' }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the bootstrap's content, see above
  }, [hasWorkspace, bootstrapKey])

  const setActiveJobId = useCallback((id: string | null) => {
    setActive(id)
    writeJobHash(id)
  }, [])

  // In-app navigation drops the hash; put the job id back so a reload still resumes the panel.
  useEffect(() => {
    if (readJobHash() !== activeJobId) writeJobHash(activeJobId)
  }, [routeKey, activeJobId])

  useEffect(() => {
    const onHash = () => setActive(readJobHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const jobFinished = useCallback((jobId?: string) => {
    if (typeof jobId === 'string') setFinishedJobId(jobId)
    setVersion((v) => v + 1)
    refresh()
  }, [refresh])

  const api = useMemo<ActionsApi>(
    () => ({ state, activeJobId, jobRunning: activeJobId !== null && activeJobId !== finishedJobId, setActiveJobId, version, jobFinished, go, hideDock, hosted: !!workspace?.host }),
    [state, activeJobId, finishedJobId, setActiveJobId, version, jobFinished, go, hideDock, workspace?.host],
  )

  return (
    <Context.Provider value={api}>
      {children}
      {state.mode === 'on' && activeJobId && dockHidden === 0 && <JobPanel key={activeJobId} jobId={activeJobId} bootstrap={state.bootstrap} />}
    </Context.Provider>
  )
}
