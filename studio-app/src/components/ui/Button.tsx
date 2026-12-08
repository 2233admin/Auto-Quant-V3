import type { ComponentPropsWithRef, ReactNode } from 'react'

export type ButtonVariant = 'primary' | 'outline' | 'quiet' | 'ghost' | 'danger'
type Appearance = { variant?: ButtonVariant; size?: 'sm' | 'md'; icon?: ReactNode }
const classes = (variant: ButtonVariant, size: 'sm' | 'md', extra: string) =>
  `ui-button ui-button--${variant} ui-button--${size} ${extra}`.trimEnd()

export function Button({ variant = 'outline', size = 'md', icon, className = '', children, type = 'button', ...props }: Appearance & ComponentPropsWithRef<'button'>) {
  return <button {...props} type={type} className={classes(variant, size, className)}>{icon}{children}</button>
}

/** A navigation action keeps its URL, link role and browser context menu. */
export function ButtonLink({ variant = 'outline', size = 'md', icon, className = '', children, ...props }: Appearance & ComponentPropsWithRef<'a'>) {
  return <a {...props} className={classes(variant, size, className)}>{icon}{children}</a>
}
