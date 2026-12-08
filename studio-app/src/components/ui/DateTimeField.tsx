import { CalendarField, type DateFieldProps } from './DateField'

export function DateTimeField(props: DateFieldProps) {
  return <CalendarField {...props} precision="datetime-local" />
}
