import type { ComponentPropsWithRef } from 'react'

type Props = ComponentPropsWithRef<'button'> & { 'aria-label': string; size?: 'sm' }

export function IconButton({ className = '', size: _size, type = 'button', ...props }: Props) {
  return <button {...props} type={type} className={`ui-icon-button ${className}`.trimEnd()} />
}
