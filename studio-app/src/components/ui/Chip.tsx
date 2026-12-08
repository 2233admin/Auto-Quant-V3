import type { ComponentPropsWithoutRef } from 'react'

export function Chip({ size = 'sm', className = '', ...props }: ComponentPropsWithoutRef<'span'> & { size?: 'sm' | 'xs' | 'wrap' }) {
  return <span {...props} className={`ui-chip ui-chip--${size} ${className}`.trimEnd()} />
}
