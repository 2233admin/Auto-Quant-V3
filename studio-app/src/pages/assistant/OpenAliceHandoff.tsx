import { useEffect, useState } from 'react'
import { getJson } from '../../api'
import { uiText } from '../../i18n'

export type OpenAliceLink = { url: string; originSource: 'environment' | 'configured-port' | 'default-port'; workspaceId: string | null }

/**
 * The assistant is OpenAlice. Studio has no conversation API into it, so the page opens OpenAlice's own AutoQuant
 * desk (or its AutoQuant landing page when no default desk is set). The link is built by Studio's backend from local
 * OpenAlice settings; Studio never talks to OpenAlice itself.
 */
export function OpenAliceHandoffView({ link }: { link: OpenAliceLink | null }) {
  const notes = link ? [
    ...(!link.workspaceId ? [uiText('No default AutoQuant desk is set in OpenAlice yet; the link opens its AutoQuant page.')] : []),
    ...(link.originSource === 'default-port' ? [uiText('Using the default OpenAlice port. Set AQ_OPENALICE_URL if OpenAlice runs elsewhere.')] : []),
  ] : []
  return (
    <section className="oa-handoff" aria-labelledby="oa-handoff-title">
      <h2 id="oa-handoff-title" translate="no">OpenAlice</h2>
      <p>{uiText('Research conversations run in OpenAlice. It works through AutoQuant, and keeps approvals and the Inbox.')}</p>
      {/* The loading state has the same lines as the loaded one (button, address, note, start hint), so the folded
          local agent below does not move when the link arrives. */}
      <p><a className="abtn abtn--primary" href={link?.url} target="_blank" rel="noopener noreferrer" aria-disabled={!link || undefined} style={link ? undefined : { visibility: 'hidden' }}>{uiText('Open in OpenAlice')}</a></p>
      <p className="small muted mono" translate="no">{link ? link.url : uiText('Loading…')}</p>
      {(!link || notes.length > 0) && <p className={`small muted oa-note${link ? '' : ' is-reserve'}`}>{link ? notes.join(' ') : null}</p>}
      <p className="small muted">{uiText('If the page does not open, start OpenAlice first:')} <code translate="no">openalice up</code></p>
    </section>
  )
}

export function OpenAliceHandoff() {
  const [link, setLink] = useState<OpenAliceLink | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    getJson<OpenAliceLink>('/api/v1/openalice', controller.signal).then(setLink, () => {})
    return () => controller.abort()
  }, [])
  return <OpenAliceHandoffView link={link} />
}
