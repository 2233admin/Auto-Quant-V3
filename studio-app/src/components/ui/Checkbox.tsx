import type { ComponentPropsWithRef } from 'react'

type Props = Omit<ComponentPropsWithRef<'input'>, 'type' | 'checked' | 'aria-checked'> & { checked: boolean }

/** Native form and keyboard behavior; name supplied by the associated label or aria-label. */
export function Checkbox({ checked, className = '', ...props }: Props) {
  return <input {...props} type="checkbox" className={`ui-checkbox ${className}`.trimEnd()} checked={checked} aria-checked={checked} />
}
