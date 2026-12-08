import type { ReactNode } from 'react'
import { Icon, type IconName } from './icons'
import './marks.css'

export { Icon }

export function SectionBar({ icon, children, as: Tag = 'div', className = '', id }: { icon?: IconName; children: ReactNode; as?: 'div' | 'h2' | 'h3'; className?: string; id?: string }) {
  return <Tag className={`sec-bar ${className}`.trim()} id={id}>
    {icon && <Icon name={icon} />}
    <span className="sec-bar-title">{children}</span>
  </Tag>
}
