import type { ProjectSnapshot } from '../api'
import { uiTemplate, uiText } from '../i18n'
import { Notice } from '../Notice'

export type WithheldAudit = NonNullable<ProjectSnapshot['factorExplorerWithheld']>

/** The Project's withheld Factor audit when it is `runId`'s, else null; older Cores publish none. */
export function withheldFor(project: Pick<ProjectSnapshot, 'factorExplorerWithheld'>, runId: string | null | undefined): WithheldAudit | null {
  const withheld = project.factorExplorerWithheld
  return withheld && runId && withheld.runId === runId ? withheld : null
}

/** Core withholds this Run's Factor explorer with its hidden audit: the Run and Core's code, nothing else. */
export function AuditWithheld({ withheld }: { withheld: WithheldAudit }) {
  return <Notice kind="info" label={uiText('Info')} title={uiTemplate('Audit withheld for Run {0}.', [withheld.runId])}>
    <p className="mono small" translate="no">{withheld.code}</p>
  </Notice>
}
