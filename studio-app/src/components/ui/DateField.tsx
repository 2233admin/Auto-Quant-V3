import { useId, useRef, type ComponentPropsWithoutRef } from 'react'
import { uiTemplate, uiText } from '../../i18n'
import { IconButton } from './IconButton'

export type DateFieldProps = Omit<ComponentPropsWithoutRef<'input'>, 'type'>

export function CalendarField({ precision, className = '', id, disabled, readOnly, ...input }: DateFieldProps & { precision: 'date' | 'datetime-local' }) {
  const ref = useRef<HTMLInputElement>(null)
  const fallbackId = useId()
  const label = input['aria-label']
  const open = () => {
    const field = ref.current
    if (!field) return
    field.focus()
    // Embedded desks can prohibit native pickers. The field still accepts keyboard editing.
    try { field.showPicker?.() } catch (error) { if (!(error instanceof DOMException)) throw error }
  }
  return <span className="ui-date">
    <input {...input} ref={ref} id={id ?? fallbackId} className={`ui-date-input ${className}`.trimEnd()} type={precision} disabled={disabled} readOnly={readOnly} />
    <IconButton className="ui-date-picker" aria-controls={id ?? fallbackId} aria-label={label ? uiTemplate('Open calendar: {0}', [label]) : uiText('Open calendar')} disabled={disabled || readOnly} onClick={open}>
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true"><rect x="2.5" y="3.5" width="11" height="10" rx="1" /><path d="M2.5 6.5h11M5 2v3M11 2v3" /></svg>
    </IconButton>
  </span>
}

export function DateField(props: DateFieldProps) {
  return <CalendarField {...props} precision="date" />
}
