import { Button, ButtonLink } from '../../components/ui'
import { useState } from 'react'
import type { ProjectSnapshot } from '../../api'
import { uiText, uiValue } from '../../i18n'
import { routeHref } from '../../route'
import { useOptionalActions } from '../../actions/ActionsContext'
import { StartSessionDialog } from '../../actions/StartSessionDialog'
import { CopyButton } from '../../actions/CopyButton'
import { Modal } from '../../shell/Modal'

type Action = { id: string; argv?: string[]; display?: string }

/** Where the recommended command already lives in Studio. null: Studio has no surface for it, so the command stays. */
export type NextMoveTarget =
  | { kind: 'link'; href: string; label: string; reasons: string[] }
  | { kind: 'start-session'; studyId: string; label: string }

const flag = (argv: string[] | undefined, name: string) => {
  const i = argv?.indexOf(name) ?? -1
  return i >= 0 ? argv?.[i + 1] : undefined
}

/** A session.show recommendation is about why the Session is blocked; the snapshot already carries that. */
function sessionReasons(project: ProjectSnapshot, sessionId: string): string[] {
  const s = project.sessions.find((row) => (row.session?.id ?? row.id) === sessionId)
  return (s?.authority?.issues ?? []).map((issue) => uiValue(issue.message)).filter(Boolean)
}

export function nextMoveTarget(project: ProjectSnapshot, action: Action): NextMoveTarget | null {
  switch (action.id) {
    case 'session.show': {
      const session = flag(action.argv, '--session')
      if (!session) return null
      return { kind: 'link', href: `#session-${session}`, label: uiText('Show this Session'), reasons: sessionReasons(project, session) }
    }
    case 'study.inspect':
      return { kind: 'link', href: '#sec-studies', label: uiText('Show the Study'), reasons: [] }
    case 'run.show': {
      const run = flag(action.argv, '--run')
      return run ? { kind: 'link', href: routeHref({ view: 'run', id: project.id, run }), label: uiText('Open this Run'), reasons: [] } : null
    }
    case 'report.show':
      return { kind: 'link', href: '#sec-docs', label: uiText('Show Reports'), reasons: [] }
    case 'session.start': {
      const study = flag(action.argv, '--study')
      return study ? { kind: 'start-session', studyId: study, label: uiText('Start research Session') } : null
    }
    case 'session.check':
    case 'experiment.evaluate':
      return project.factorExplorer
        ? { kind: 'link', href: `${routeHref({ view: 'factor', id: project.id })}&idea=1`, label: uiText('Continue in the Factor workbench'), reasons: [] }
        : null
    default:
      return null
  }
}

/** The recommended move as a button; the exact command stays available, folded, for agents and terminals. */
export function NextMoveAction({ project, action }: { project: ProjectSnapshot; action: Action }) {
  const actions = useOptionalActions()
  const bootstrap = actions?.state.mode === 'on' ? actions.state.bootstrap : null
  const [open, setOpen] = useState(false)
  const target = nextMoveTarget(project, action)
  const command = action.display ? (
    <div className="cmdrow">
      <pre className="cmd mono" translate="no">{action.display}</pre>
      <CopyButton text={action.display} label={uiText('Copy command')} />
    </div>
  ) : null
  if (!target) return command
  return (
    <>
      {target.kind === 'link' && target.reasons.length > 0 && (
        <ul className="pj-next-reasons">
          {target.reasons.map((reason) => <li key={reason}>{reason}</li>)}
        </ul>
      )}
      <p className="pj-next-go">
        {target.kind === 'link' ? (
          <ButtonLink variant="primary" href={target.href}>{target.label}</ButtonLink>
        ) : (
          <>
            <Button type="button" variant="primary" disabled={!bootstrap} onClick={() => setOpen(true)}>{target.label}</Button>
            {actions?.state.mode === 'off' && <span className="small muted"> {uiText('Read-only session: actions are off.')}</span>}
          </>
        )}
      </p>
      {command && (
        <details className="pj-next-cmd">
          <summary className="small muted">{uiText('Command line')}</summary>
          {command}
        </details>
      )}
      {target.kind === 'start-session' && (
        <Modal open={open} onClose={() => setOpen(false)} label={uiText('Confirm Start session')} className="adialog">
          {open && bootstrap && (
            <StartSessionDialog project={project} bootstrap={bootstrap} studyId={target.studyId}
              onClose={() => setOpen(false)} onLaunched={(jobId) => { setOpen(false); actions?.setActiveJobId(jobId) }} />
          )}
        </Modal>
      )}
    </>
  )
}
