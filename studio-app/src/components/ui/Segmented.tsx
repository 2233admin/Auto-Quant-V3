import { useRef, type ComponentPropsWithoutRef } from 'react'
import { useSlidingHighlight } from '../motion/useSlidingHighlight'

/** Shared segmented surface; callers own selection, roving focus and radio/tab relationships. */
export function Segmented({ className = '', ...props }: ComponentPropsWithoutRef<'div'> & { role: 'radiogroup' | 'tablist' | 'group' }) {
  const group = useRef<HTMLDivElement>(null)
  useSlidingHighlight(group, { items: '.ui-segment', active: '.ui-segment:is([aria-checked="true"], [aria-selected="true"], [aria-pressed="true"])', skipActiveHover: true })
  return <div {...props} ref={group} className={`ui-segmented mo-hl mo-hl--seg ${className}`.trimEnd()} />
}
