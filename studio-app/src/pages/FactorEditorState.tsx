import { Button } from '../components/ui'
import { uiTemplate, uiText, uiValue } from '../i18n'
import { STATE_COPY } from '../components/stateCopy'
import { ActionRow } from '../components/workbench'
import { CopyButton } from '../actions/CopyButton'

/**
 * `carriesDraft`: Restart takes the editor's unsaved source to the new Session; the title says so. `fresh`: the Study has
 * no Session to restart (a failed first Run), so the same `session.start` reads "Start session". `blocked`: the action
 * catalogue's reason the Study cannot start a Session now.
 */
export function SessionRecovery({ reason, actions, command, onRestart, busy = false, carriesDraft = false, fresh = false, blocked = null }: { reason: string; actions: boolean; command: string; onRestart: () => void; busy?: boolean; carriesDraft?: boolean; fresh?: boolean; blocked?: string | null }) {
  const cause = reason.match(/is stale\b[^(]*\((.*)\)\s*$/)?.[1]
  const stale = /stale/i.test(reason)
  const label = uiText(fresh ? 'Start session' : 'Restart session')
  return <div className="idea-session-recovery" role="note"><p title={uiValue(reason)}>{stale ? (cause ? uiTemplate('Stale session: {0}', [uiValue(cause)]) : STATE_COPY.stale) : uiValue(reason)}</p>{stale && <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>{STATE_COPY.refresh}</Button>}{actions
    ? <ActionRow secondary={[busy ? { label, disabled: true, disabledReason: uiText("Wait for the current action to finish.") } : blocked ? { label, disabled: true, disabledReason: uiValue(blocked) } : { label, onClick: onRestart, title: carriesDraft ? uiText('Carries your unsaved source to the new Session.') : undefined }]} />
    : <div className="idea-enable"><code>{command}</code><CopyButton text={command} label={uiText("Copy enable command")} /></div>}</div>
}
