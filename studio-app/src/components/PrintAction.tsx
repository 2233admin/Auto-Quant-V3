import { uiText } from '../i18n'
import type { ActionButton } from './workbench'

/** The browser's own print dialog is the export: "Save as PDF" there writes the page as print.css lays it out. */
export function printPage(): void {
  window.print()
}

/**
 * A result-bar button beside Export JSON. Read-only, so it works when Studio runs without --allow-actions. The visible
 * label is the short "Print" so the Run selector and every result action share one line; the full name is the
 * accessible name and opens the tooltip.
 */
export function printAction(): ActionButton {
  return {
    label: uiText('Print'),
    ariaLabel: uiText('Print / save as PDF'),
    onClick: printPage,
    title: uiText("Print / save as PDF: opens the browser's print dialog; choose Save as PDF there to export this page."),
  }
}

export type PrintIdentity = { project: string; runId: string; studyId: string; inputHash?: string; studyHash?: string; sourceHash?: string }

/** On paper only (print.css hides it on screen): which immutable Run a printed sheet came from. Only values the page already holds. */
export function PrintHeader({ title, identity, url }: { title: string; identity: PrintIdentity; url?: string }) {
  const address = url ?? (typeof window === 'undefined' ? '' : window.location.href)
  const rows: [string, string | undefined][] = [
    [uiText('Project'), identity.project],
    [uiText('Run'), identity.runId],
    [uiText('Study'), identity.studyId],
    [uiText('Input hash'), identity.inputHash],
    [uiText('Study hash'), identity.studyHash],
    [uiText('Candidate source hash'), identity.sourceHash],
    [uiText('Page address'), address],
  ]
  return (
    <header className="print-header">
      <p className="print-header-title"><span translate="no">AutoQuant Studio</span> · {title}</p>
      <dl className="print-header-ids">
        {rows.filter(([, value]) => value).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd translate="no">{value}</dd>
          </div>
        ))}
      </dl>
    </header>
  )
}
