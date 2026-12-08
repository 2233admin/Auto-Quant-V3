import { Chip } from '../components/ui'
import { translate, uiText, useLanguage } from '../i18n'
import { Info } from '../components/Info'
import type { JobStatus } from '../actions/types'
import type { CheckVerdict } from './candidateCheck'
import './checkBadge.css'

type Tr = (en: string, zh: string) => string

/** Saved editor text and Core's verdict, retained only after the post-check file hash matched. */
export type CheckMark = { source: string; verdict: CheckVerdict }
export type CheckState = 'none' | 'running' | CheckVerdict['kind'] | 'stale'

/** A verdict only describes the source it ran on: once the text changes, the badge asks for a new check. */
export function checkState(mark: CheckMark | null, source: string, running: boolean): CheckState {
  if (running) return 'running'
  if (!mark) return 'none'
  if (mark.source !== source) return 'stale'
  return mark.verdict.kind
}

/** The badge label and what it means, for one state. */
export function checkCopy(state: CheckState, tr: Tr): [label: string, meaning: string] {
  const copy: Record<CheckState, [string, string]> = {
    none: [tr('Not checked', '未检查'), tr('No check has run on this text yet. Check runs the fixed preflight (aq session check); it creates no trial.', '尚未检查这段源码。检查会运行固定预检（aq session check），不产生试验。')],
    running: [tr('Checking…', '检查中…'), tr('The fixed preflight is running on the saved source.', '正在对已保存的源码运行固定预检。')],
    passed: [tr('Check passed', '检查通过'), uiText('Preflight passed. The saved file hash matched after the check.')],
    failed: [tr('Check failed', '检查未通过'), uiText('Preflight failed. The saved file hash matched after the check. Edit the candidate and check again.')],
    'not-run': [tr('Check did not finish', '检查未完成'), tr('The check ended without a preflight verdict: Core refused it, it timed out, it was cancelled or the command stopped with an error. It says nothing about whether this source passes.', '检查结束时没有预检结论：Core 拒绝了检查、检查超时、被取消，或命令出错退出。这并不说明这份源码是否通过。')],
    unreadable: [tr('Check result unreadable', '检查结果无法读取'), tr('The check ended without a result Studio could read. Run aq session check to see it.', '检查结束，但 Studio 无法读取其结果。请运行 aq session check 查看。')],
    stale: [tr('Needs check', '需要检查'), tr('The text changed after the last check, so that verdict no longer applies.', '上次检查后文本已修改，那次结论不再适用。')],
  }
  return copy[state]
}

/** Why a check produced no verdict: Core's own reason when it gave one, otherwise how the job ended. */
function noVerdictReason(verdict: CheckVerdict, tr: Tr): string | null {
  if (verdict.kind !== 'not-run') return null
  if (verdict.issue) return verdict.issue
  const ended: Partial<Record<JobStatus, string>> = { 'timed-out': tr('The check timed out.', '检查超时。'), cancelled: tr('The check was cancelled.', '检查已取消。'), failed: tr('The check command stopped with an error.', '检查命令出错退出。') }
  return ended[verdict.job] ?? null
}

/** The status line for a finished check. */
export function verdictLine(verdict: CheckVerdict, tr: Tr): string {
  switch (verdict.kind) {
    case 'passed':
      return tr('Preflight passed.', '预检查通过。')
    case 'failed':
      return verdict.text
    case 'not-run':
      return [tr('The check did not finish, so there is no verdict.', '检查未完成，因此没有结论。'), verdict.text].filter(Boolean).join(' ')
    case 'unreadable':
      return [tr('The check ended without a result Studio could read. Run aq session check to see it.', '检查结束，但 Studio 无法读取其结果。请运行 aq session check 查看。'), verdict.text].filter(Boolean).join(' ')
  }
}

/** The validation badge beside the code field: the `aq session check` state of the text in the field, with its meaning one keyboard-reachable "?" away. */
export function CheckBadge({ state }: { state: CheckState }) {
  const language = useLanguage()
  const tr: Tr = (en, zh) => translate(language, en, zh)
  const [label, meaning] = checkCopy(state, tr)
  return (
    <span className="ck-box">
      <Chip size="xs" className={`ck ck--${state}`} role="status">{label}</Chip>
      <Info label={tr('What this check state means', '此检查状态的含义')}>
        <p>{meaning}</p>
      </Info>
    </span>
  )
}

/**
 * The line under the code field's head: Core's first failing message for a failed preflight, or the reason a check
 * produced no verdict. A reason is never shown under a heading that says a check failed.
 */
export function CheckIssue({ verdict }: { verdict: CheckVerdict }) {
  const language = useLanguage()
  const tr: Tr = (en, zh) => translate(language, en, zh)
  if (verdict.kind === 'failed' && verdict.issue) {
    return (
      <p className="ck-issue small" role="alert">
        <span className="ck-issue-k">{tr('First failing check:', '首个未通过的检查：')}</span>{' '}
        <span translate="no">{verdict.issue}</span>
      </p>
    )
  }
  const reason = noVerdictReason(verdict, tr)
  if (!reason) return null
  return (
    <p className="ck-issue ck-issue--reason small">
      <span className="ck-issue-k">{tr('Why there is no verdict:', '没有结论的原因：')}</span>{' '}
      <span translate={verdict.issue ? 'no' : undefined}>{reason}</span>
    </p>
  )
}
