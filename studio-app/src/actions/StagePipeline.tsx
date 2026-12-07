import { uiTemplate, uiText, uiValue } from '../i18n'
import { Glyph, type GlyphKind } from '../design/icons'
import type { Job, StageState } from './types'

/** Stage states as the job payload reports them, in the words the page shows. Never inferred from time or output. */
const LOOK: Record<StageState, { glyph: GlyphKind; word: string; cls: string }> = {
  done: { glyph: 'confirmed', get word() { return uiText("done") }, cls: 'is-done' },
  running: { glyph: 'running', get word() { return uiText("current") }, cls: 'is-current' },
  failed: { glyph: 'error', get word() { return uiText("failed") }, cls: 'is-failed' },
  skipped: { glyph: 'dropped', get word() { return uiText("blocked") }, cls: 'is-blocked' },
  pending: { glyph: 'proposed', get word() { return uiText("waiting") }, cls: 'is-pending' },
  unreported: { glyph: 'empty', get word() { return uiText("not reported by this Run") }, cls: 'is-unreported' },
}

function measuredLabel(id: string): string {
  switch (id) {
    case 'inputs-frozen': return uiText("inputs frozen")
    case 'judge-started': return uiText("judge started")
    case 'panel-built': return uiText("panel built")
    case 'candidate-evaluated': return uiText("candidate evaluated")
    case 'cross-section-applied': return uiText("cross section applied")
    case 'tear-sheet-published': return uiText("tear sheet published")
    case 'judge-exited': return uiText("judge exited")
    case 'evidence-validated': return uiText("evidence validated")
    case 'run-recorded': return uiText("run recorded")
    default: return id
  }
}

export function measuredStageText(job: Job): string {
  const counts = job.stageCounts
  if (!counts) return job.actionId === 'session.start' ? uiText('Baseline Run stages') : uiText('Measured stages')
  return job.actionId === 'session.start'
    ? uiTemplate('Baseline Run: {0}/{1} stages complete', [counts.completed, counts.total])
    : uiTemplate('{0}/{1} stages complete', [counts.completed, counts.total])
}

/**
 * Each stage carries its state as a shape and a word. Whole-action jobs describe a plan;
 * measured jobs show the stages Core actually included in the receipt, in its order.
 */
export function StagePipeline({ job }: { job: Pick<Job, 'stages' | 'stageMode' | 'actionId'> }) {
  const whole = job.stageMode === 'whole-action'
  const measured = job.stageMode === 'measured'
  return (
    <div className="stages">
      {measured && job.actionId === 'session.start' && <p className="small">{uiText('Baseline Run stages')}</p>}
      <ol className="stages-list" aria-label={measured ? uiText("Measured stages") : uiText("Planned stages")}>
        {job.stages.map((stage, index) => {
          const look = LOOK[stage.state] ?? LOOK.pending
          return (
            <li key={stage.id} className={`stage ${look.cls}`}>
              <span className="stage-n" aria-hidden="true">{index + 1}</span>
              <span className="stage-label">{measured ? measuredLabel(stage.id) : uiValue(stage.label)}</span>
              <span className="stage-state">
                <Glyph kind={look.glyph} />
                {look.word}
              </span>
            </li>
          )
        })}
      </ol>
      {whole && (
        <p className="small muted stages-note">{uiText("Studio reports this command as a whole, not stage by stage. The stages show the planned path, not measured progress.")}</p>
      )}
    </div>
  )
}
