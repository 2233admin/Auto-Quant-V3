import { translate, useLanguage } from '../i18n'
import type { CheckVerdict } from './candidateCheck'
import './checkBadge.css'

/** The last check this page ran: the exact source it checked and Core's verdict. */
export type CheckMark = { source: string; verdict: CheckVerdict }
export type CheckState = 'none' | 'running' | 'passed' | 'failed' | 'unreadable' | 'stale'

/** A verdict only describes the source it ran on: once the text changes, the badge asks for a new check. */
export function checkState(mark: CheckMark | null, source: string, running: boolean): CheckState {
  if (running) return 'running'
  if (!mark) return 'none'
  if (mark.source !== source) return 'stale'
  if (!mark.verdict.readable) return 'unreadable'
  return mark.verdict.ok ? 'passed' : 'failed'
}

/** The validation badge beside the code field: the `aq session check` state of the text in the field. */
export function CheckBadge({ state }: { state: CheckState }) {
  const language = useLanguage()
  const tr = (en: string, zh: string) => translate(language, en, zh)
  const [label, title] = {
    none: [tr('Not checked', '未检查'), tr('No check has run on this text yet. Check runs the fixed preflight (aq session check); it creates no trial.', '尚未检查这段源码。检查会运行固定预检（aq session check），不产生试验。')],
    running: [tr('Checking…', '检查中…'), tr('The fixed preflight is running on the saved source.', '正在对已保存的源码运行固定预检。')],
    passed: [tr('Check passed', '检查通过'), tr('This exact source passed the fixed preflight.', '这份源码通过了固定预检。')],
    failed: [tr('Check failed', '检查未通过'), tr('This exact source failed the fixed preflight. Edit it, then check again.', '这份源码未通过固定预检。修改后再检查。')],
    unreadable: [tr('Check result unreadable', '检查结果无法读取'), tr('The check ended without a result Studio could read. Run aq session check to see it.', '检查结束，但 Studio 无法读取其结果。请运行 aq session check 查看。')],
    stale: [tr('Needs check', '需要检查'), tr('The text changed after the last check, so that verdict no longer applies.', '上次检查后文本已修改，那次结论不再适用。')],
  }[state]
  return <span className={`ck ck--${state}`} role="status" title={title}>{label}</span>
}

/** The first failing message Core published for the check, shown inline under the code field's head. */
export function CheckIssue({ issue }: { issue: string | null }) {
  const language = useLanguage()
  if (!issue) return null
  return (
    <p className="ck-issue small" role="alert">
      <span className="ck-issue-k">{translate(language, 'First failing check:', '首个未通过的检查：')}</span>{' '}
      <span translate="no">{issue}</span>
    </p>
  )
}
