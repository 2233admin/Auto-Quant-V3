import { uiTemplate, uiText, uiValue } from '../i18n'
import { STATE_COPY } from '../components/stateCopy'
import { ActionRow } from '../components/workbench'
import { CopyButton } from '../actions/CopyButton'

/** `carriesDraft`: Restart takes the editor's unsaved source to the new Session; the title says so. */
export function SessionRecovery({ reason, actions, command, onRestart, busy = false, carriesDraft = false }: { reason: string; actions: boolean; command: string; onRestart: () => void; busy?: boolean; carriesDraft?: boolean }) {
  const cause = reason.match(/is stale\b[^(]*\((.*)\)\s*$/)?.[1]
  const stale = /stale/i.test(reason)
  return <div className="idea-session-recovery" role="note"><p title={uiValue(reason)}>{stale ? (cause ? uiTemplate('Stale session: {0}', [uiValue(cause)]) : STATE_COPY.stale) : uiValue(reason)}</p>{stale && <button className="wb-link" onClick={() => window.location.reload()}>{STATE_COPY.refresh}</button>}{actions
    ? <ActionRow secondary={[busy ? { label: uiText("Restart session"), disabled: true, disabledReason: uiText("Wait for the current action to finish.") } : { label: uiText("Restart session"), onClick: onRestart, title: carriesDraft ? uiText('Carries your unsaved source to the new Session.') : undefined }]} />
    : <div className="idea-enable"><code>{command}</code><CopyButton text={command} label={uiText("Copy enable command")} /></div>}</div>
}
