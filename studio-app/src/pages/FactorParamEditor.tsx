import { useId } from 'react'
import { Info } from '../components/Info'
import { uiTemplate, uiText } from '../i18n'
import type { ParamValues } from './factorVariant'
import { PredictionAssetCheckbox } from './PredictionAssetCheckbox'
import type { ParamRow } from './StudyParams'
import './paramEditor.css'

/**
 * The five primary parameters as controls, laid out like the reference: window across, then horizon and groups, then
 * direction and universe. The values are a draft for a new Study; the frozen Study is never edited. Direction has no
 * variant field, so it stays a read-only value with its reason in the title.
 */
export function FactorParamEditor({ rows, frozen, value, onChange, horizons, quantiles, universe, groupsReason, disabled = false }: {
  rows: ParamRow[]; frozen: ParamValues; value: ParamValues; onChange: (next: ParamValues) => void
  horizons: number[]; quantiles: number[]; universe: string[]; groupsReason: string | null; disabled?: boolean
}) {
  const id = useId()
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
  return <fieldset className="pe" disabled={disabled}>
    <legend className="sr-only">{uiText('Analysis parameters')}</legend>
    <div className="pe-row pe-row--wide" data-param="window" data-changed={changed.window || undefined}>
      {label('window')}
      <span className="pe-window" role="group" aria-labelledby={`${id}-window`}>
        <input type="date" aria-label={uiText('Analysis window start')} value={value.start} max={value.end || undefined} onChange={e => set({ start: e.target.value })} />
        <span aria-hidden="true">→</span>
        <input type="date" aria-label={uiText('Analysis window end')} value={value.end} min={value.start || undefined} onChange={e => set({ end: e.target.value })} />
      </span>
    </div>
    <div className="pe-row" data-param="horizon" data-changed={changed.horizon || undefined}>
      {label('horizon', `${id}-h`)}
      <select id={`${id}-h`} value={value.horizon ?? ''} onChange={e => set({ horizon: Number(e.target.value) })}>
        {value.horizon == null && <option value="">—</option>}
        {horizons.map(h => <option key={h} value={h}>{uiTemplate('{0}-bar', [h])}</option>)}
      </select>
    </div>
    <div className="pe-row" data-param="groups" data-changed={changed.groups || undefined}>
      {label('groups', `${id}-q`)}
      <select id={`${id}-q`} value={value.quantiles ?? ''} disabled={!!groupsReason} title={groupsReason ?? undefined}
        aria-describedby={groupsReason ? `${id}-qr` : undefined} onChange={e => set({ quantiles: Number(e.target.value) })}>
        {value.quantiles == null && <option value="">—</option>}
        {quantiles.map(q => <option key={q} value={q}>{uiTemplate('{0} groups', [q])}</option>)}
      </select>
      {groupsReason && <span id={`${id}-qr`} className="sr-only">{groupsReason}</span>}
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
