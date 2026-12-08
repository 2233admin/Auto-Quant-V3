import type { ReactNode } from 'react'
import { Icon, type IconName } from '../../design/icons'
import { IconButton } from './IconButton'
import './pageHeader.css'

type Back = { label: string } & ({ href: string } | { onClick: () => void })
type Props = {
  title: ReactNode; description?: ReactNode; icon?: IconName
  variant?: 'list' | 'detail'; back?: Back; actions?: ReactNode
  titleAction?: ReactNode; descriptionAction?: ReactNode
}

/** Page identity; navigation stays a link when its destination is known. */
export function PageHeader({ title, description, icon = 'folder', back, variant = back ? 'detail' : 'list', actions, titleAction, descriptionAction }: Props) {
  return <header className={`page-header page-header--${variant}`} data-measure="title">
    {back ? 'href' in back
      ? <a className="ui-icon-button" href={back.href} aria-label={back.label} title={back.label}><Icon name="back" /></a>
      : <IconButton onClick={back.onClick} aria-label={back.label} title={back.label}><Icon name="back" /></IconButton>
      : <Icon name={icon} />}
    <div className="page-header-copy">
      <div className="page-header-line"><h1 title={typeof title === 'string' ? title : undefined}>{title}</h1>{titleAction}</div>
      {(description || descriptionAction) && <div className="page-header-line page-header-sub"><div className="page-header-description" title={typeof description === 'string' ? description : undefined}>{description}</div>{descriptionAction}</div>}
    </div>
    {actions && <div className="page-header-actions">{actions}</div>}
  </header>
}
