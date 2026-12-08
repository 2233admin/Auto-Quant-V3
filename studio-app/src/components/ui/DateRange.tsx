import type { ReactNode } from 'react'
import { CalendarField, type DateFieldProps } from './DateField'

type Props = { start: DateFieldProps; end: DateFieldProps; precision?: 'date' | 'datetime-local'; note?: ReactNode }

export function DateRange({ start, end, precision = 'date', note }: Props) {
  return <span className="ui-date-range">
    <CalendarField {...start} precision={precision} />
    <span aria-hidden="true">→</span>
    <CalendarField {...end} precision={precision} />
    {note && <span className="ui-date-note">{note}</span>}
  </span>
}
