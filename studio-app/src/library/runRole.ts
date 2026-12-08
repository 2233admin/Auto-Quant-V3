import { uiText } from '../i18n'

/** Core's Run role word (`baseline`, `leader`, `latest`) as a label; an unknown role stays as Core wrote it. */
export function roleWord(role: string): string {
  if (role === 'baseline') return uiText('baseline')
  if (role === 'leader') return uiText('leader')
  if (role === 'latest') return uiText('latest')
  return role
}
