import { DateRange, Select } from '../components/ui'
import { useId } from 'react'
import type { Capability, ParameterSupport } from '../actions/ideaApi'
import { Info } from '../components/Info'
import { uiTemplate, uiText } from '../i18n'
import { closeInput, inputClose, UTC_CLOSE, type ParamValues } from './factorVariant'
import { PredictionAssetCheckbox } from './PredictionAssetCheckbox'
import type { ParamRow } from './StudyParams'
import './paramEditor.css'

/** Core's capability reason codes (docs/STUDIO.md, Parameter availability), in the catalogue's words. */
const CAPABILITY_REASONS: Record<string, string> = {
  'intake.window-unsupported': 'A date window applies only to daily date-only packages.',
  'study.cross-section-daily': 'A cross-section needs a daily date-only package.',
  'study.cross-section-universe': 'A cross-section allows at most 256 dataset assets.',
  'intake.cross-section-mode': 'A cross-section needs at least four prediction assets.',
  'study.quantile-population': 'Groups need a cross-sectional prediction population.',
  'horizon.insufficient-history': 'Not enough history for this horizon after the purged splits.',
}

/** The reason an unsupported capability gives, or null when it is supported or not published. An unknown code is shown as is. */
export function capabilityReason(capability: Capability | null | undefined): { code: string; text: string } | null {
  if (!capability || capability.supported !== false) return null
  const code = capability.reason ?? 'unsupported'
  return { code, text: CAPABILITY_REASONS[code] ? uiText(CAPABILITY_REASONS[code]) : code }
}

/**
 * The five primary parameters as controls, laid out like the reference: window across, then horizon and groups, then
 * direction and universe. The values are a draft for a new Study; the frozen Study is never edited. Direction has no
 * variant field, so it stays a read-only value with its reason in the title. `support` is the server's per-capability
 * availability: an unsupported row is disabled with Core's reason; absent, every row is editable.
 */
export function FactorParamEditor({ rows, frozen, value, onChange, horizons, quantiles, universe, groupsReason, disabled = false, support }: {
  rows: ParamRow[]; frozen: ParamValues; value: ParamValues; onChange: (next: ParamValues) => void
  horizons: number[]; quantiles: number[]; universe: string[]; groupsReason: string | null; disabled?: boolean; support?: ParameterSupport | null
}) {
  const id = useId()
  const off = {
    window: capabilityReason(support?.windowSupported),
    horizon: capabilityReason(support?.horizonSupported),
    groups: capabilityReason(support?.groupsSupported),
  }
  const reason = (key: keyof typeof off) => off[key] && <span id={`${id}-${key}-r`} className="small muted" data-reason={off[key].code}>{off[key].text}</span>
  const row = (key: string) => rows.find(r => r.id === key)
  const set = (patch: Partial<ParamValues>) => onChange({ ...value, ...patch })
  const assetsChanged = value.assets.length !== frozen.assets.length || value.assets.some(a => !frozen.assets.includes(a))
  const changed = {
    window: value.start !== frozen.start || value.end !== frozen.end,
    horizon: value.horizon !== frozen.horizon,
    groups: value.quantiles !== frozen.quantiles,
    universe: assetsChanged,
  }
  const label = (key: string, htmlFor?: string) => {
    const r = row(key)
    if (!r) return null
    const Tag = htmlFor ? 'label' : 'span'
    return <Tag className="pe-label" id={`${id}-${key}`} {...(htmlFor ? { htmlFor } : {})}>
      {r.label}<Info label={uiTemplate('{0}: what it means', [r.label])}><p>{r.help}</p>{key === 'groups' && groupsReason && <p>{groupsReason}</p>}{key === 'direction' && <p>{r.frozen}</p>}</Info>
    </Tag>
  }
  const direction = row('direction')
  // A timestamped intraday Study freezes UTC closes: its bounds are UTC date and time, sent as Core's instants.
  const utc = UTC_CLOSE.test(frozen.start) || UTC_CLOSE.test(frozen.end)
  const shown = (bound: string) => (utc ? closeInput(bound) : bound)
  const typed = (input: string) => (utc ? inputClose(input) : input)
  return <fieldset className="pe" disabled={disabled}>
    <legend className="sr-only">{uiText('Analysis parameters')}</legend>
    <div className="pe-row pe-row--wide" data-param="window" data-changed={changed.window || undefined}>
      {label('window')}
      <span className="pe-window" role="group" aria-labelledby={`${id}-window`} aria-describedby={off.window ? `${id}-window-r` : undefined}>
        <DateRange precision={utc ? 'datetime-local' : 'date'} note={utc && <span className="small muted" translate="no">UTC</span>}
          start={{ 'aria-label': utc ? uiText('Analysis window start (UTC)') : uiText('Analysis window start'), value: shown(value.start),
            max: shown(value.end) || undefined, disabled: !!off.window, onChange: e => set({ start: typed(e.target.value) }) }}
          end={{ 'aria-label': utc ? uiText('Analysis window end (UTC)') : uiText('Analysis window end'), value: shown(value.end),
            min: shown(value.start) || undefined, disabled: !!off.window, onChange: e => set({ end: typed(e.target.value) }) }} />
      </span>
      {reason('window')}
    </div>
    <div className="pe-row" data-param="horizon" data-changed={changed.horizon || undefined}>
      {label('horizon', `${id}-h`)}
      <Select id={`${id}-h`} value={String(value.horizon ?? '')} disabled={!!off.horizon} aria-describedby={off.horizon ? `${id}-horizon-r` : undefined} onChange={next => set({ horizon: Number(next) })}
        options={[
          ...(value.horizon == null ? [{ value: '', label: '—' }] : []),
          ...horizons.map(h => ({ value: String(h), label: uiTemplate('{0}-bar', [h]) })),
        ]} />
      {reason('horizon')}
    </div>
    <div className="pe-row" data-param="groups" data-changed={changed.groups || undefined}>
      {label('groups', `${id}-q`)}
      <Select id={`${id}-q`} value={String(value.quantiles ?? '')} disabled={!!off.groups || !!groupsReason} title={off.groups ? undefined : groupsReason ?? undefined} aria-describedby={off.groups ? `${id}-groups-r` : groupsReason ? `${id}-qr` : undefined} onChange={next => set({ quantiles: Number(next) })}
        options={[
          ...(value.quantiles == null ? [{ value: '', label: '—' }] : []),
          ...quantiles.map(q => ({ value: String(q), label: uiTemplate('{0} groups', [q]) })),
        ]} />
      {off.groups ? reason('groups') : groupsReason && <span id={`${id}-qr`} className="sr-only">{groupsReason}</span>}
    </div>
    {direction && <div className="pe-row" data-param="direction">
      {label('direction')}
      <span className="pe-static" role="note" aria-labelledby={`${id}-direction`} title={direction.frozen}>{direction.value}</span>
    </div>}
    <div className="pe-row" data-param="universe" data-changed={changed.universe || undefined}>
      {label('universe')}
      <details className="pe-assets">
        <summary aria-labelledby={`${id}-universe ${id}-n`}><span id={`${id}-n`} className="mono">{uiTemplate('{0} of {1} assets', [value.assets.length, universe.length])}</span></summary>
        <div className="pe-asset-list" role="group" aria-label={uiText('Prediction assets')}>
          {universe.map(a => <PredictionAssetCheckbox key={a} asset={a} checked={value.assets.includes(a)}
            onChange={on => set({ assets: on ? [...value.assets, a] : value.assets.filter(x => x !== a) })} />)}
        </div>
      </details>
    </div>
  </fieldset>
}
