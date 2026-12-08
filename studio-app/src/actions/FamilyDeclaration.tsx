import { Button } from '../components/ui'
import { useEffect, useId, useState } from 'react'
import { uiTemplate, uiText } from '../i18n'
import { Notice } from '../Notice'
import { Info } from '../components/Info'
import { ActionHttpError, errorCopy, type ErrorCopy } from './client'
import { launchPreviewed, previewAction } from './candidateApi'
import { jobError, waitJob } from './ideaApi'
import type { ActionsBootstrap, Preview } from './types'

export const DECLARATION_REQUIRED = 'trial-gate.family-declaration-required'
export const DECLARE_ID = 'family.declare'

export type RelatedFamily = { familyId: string; question?: string | null }

/**
 * The families a refused session.start or factor.variant may repeat, from the server's structured refusal: session.start
 * names them at the top of `context`, factor.variant under `context.trialGate` (autoquant/trial_gate.py). null when it is
 * another refusal.
 */
export function relatedFamilies(error: unknown): RelatedFamily[] | null {
  if (!(error instanceof ActionHttpError) || error.code !== DECLARATION_REQUIRED) return null
  const gate = error.context?.trialGate as { possibleRelatedFamilies?: unknown } | undefined
  const list = error.context?.possibleRelatedFamilies ?? gate?.possibleRelatedFamilies
  return Array.isArray(list) ? list.filter((item): item is RelatedFamily => typeof item?.familyId === 'string') : []
}

type Choice = { kind: 'same'; familyId: string } | { kind: 'new' }

/**
 * The trial gate refused because this Study may repeat an earlier trial family. Only the caller can say whether it
 * is the same hypothesis, so Studio asks, previews the exact `aq family declare`, and records it through Core.
 */
export function FamilyDeclaration({ bootstrap, projectId, studyId, families, onDeclared }: {
  bootstrap: ActionsBootstrap
  projectId: string
  studyId: string
  families: RelatedFamily[]
  onDeclared: () => void
}) {
  const [choice, setChoice] = useState<Choice | null>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const [ack, setAck] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<ErrorCopy | null>(null)
  const name = useId()
  const ackId = useId()

  useEffect(() => {
    setPreview(null)
    setAck(false)
    setFailure(null)
    if (!choice) return
    const controller = new AbortController()
    const params = choice.kind === 'same' ? { study: studyId, sameFamily: choice.familyId } : { study: studyId, newHypothesis: true }
    previewAction(bootstrap, DECLARE_ID, projectId, params, controller.signal)
      .then(setPreview)
      .catch((reason: unknown) => { if (!controller.signal.aborted) setFailure(errorCopy(reason, 'preview the declaration')) })
    return () => controller.abort()
  }, [bootstrap, projectId, studyId, choice])

  const record = async () => {
    if (!preview) return
    setBusy(true)
    setFailure(null)
    try {
      const { jobId } = await launchPreviewed(bootstrap, preview, true)
      const job = await waitJob(bootstrap, jobId)
      if (job.status !== 'succeeded') throw new Error(jobError(job))
      onDeclared()
    } catch (reason) {
      setFailure(errorCopy(reason, 'record the declaration'))
    } finally {
      setBusy(false)
    }
  }

  const key = (c: Choice | null) => (c ? (c.kind === 'same' ? `same:${c.familyId}` : 'new') : '')
  return (
    <div className="family-declare" role="group" aria-labelledby={`${name}-title`}>
      <h3 id={`${name}-title`}>{uiText('Is this the same hypothesis as an earlier trial family?')}<Info label={uiText('About trial families')}>{uiText('This Study tests the same data scope as the trial family below. If it repeats that hypothesis, its trials are counted together with the earlier ones; if it asks something new, it gets its own family. Only you can answer this; Core records the answer and it cannot be changed later.')}</Info></h3>
      <fieldset className="family-options">
        <legend className="sr-only">{uiText('Your answer')}</legend>
        {families.map((family) => (
          <label key={family.familyId} className="family-option">
            <input type="radio" name={name} checked={key(choice) === `same:${family.familyId}`} onChange={() => setChoice({ kind: 'same', familyId: family.familyId })} />
            <span>
              {uiTemplate('Same hypothesis as {0}', [family.familyId])}
              {family.question && <span className="family-question" translate="no">{family.question}</span>}
            </span>
          </label>
        ))}
        <label className="family-option">
          <input type="radio" name={name} checked={key(choice) === 'new'} onChange={() => setChoice({ kind: 'new' })} />
          <span>{uiText('A new hypothesis: count it in its own family')}</span>
        </label>
      </fieldset>
      {preview && (
        <>
          <pre className="cmd mono" translate="no">{preview.display}</pre>
          <p className="small muted">{uiText(preview.writes)}</p>
          <div className="asecond">
            <input id={ackId} type="checkbox" checked={ack} onChange={(event) => setAck(event.target.checked)} />
            <label htmlFor={ackId}>{uiText('I understand the declaration is append-only.')}</label>
          </div>
          <p>
            <Button type="button" variant="primary" disabled={!ack || busy} onClick={() => void record()}>{busy ? uiText('Recording…') : uiText('Record declaration')}</Button>
          </p>
        </>
      )}
      {failure && <Notice kind="error" label={uiText('Error')} title={failure.title} subtitle={failure.detail} />}
    </div>
  )
}
