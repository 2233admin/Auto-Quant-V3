import { setLanguage, translate, uiTemplate, uiText, uiValue, useLanguage } from '../i18n'
import { useRef, useState, type ReactNode } from 'react'
import { useReservedRows } from '../components/reserve'
import { NewIdeaDialog } from '../pages/NewIdeaDialog'
import { useSlidingHighlight } from '../components/motion/useSlidingHighlight'
import '../components/motion/motion.css'
import { Icon, Mark, type IconName } from '../design/icons'
import { attentionItems, useRecentProjects } from '../ideas'
import { routeHref, routeProjectId, type Route } from '../route'
import type { ShellData } from '../useShellData'
import { isHosted } from './Hosted'
/**
 * Task-named libraries grouped by what they are for: the research objects a researcher builds (factors, strategies,
 * research questions, knowledge), then what executes them (runs, tuning), then support (assistant, attention,
 * settings) at the foot of the rail. The phone tab bar keeps the same order.
 */
const LIBRARY_NAV = [
  { view: 'factors', group: 'objects', get label() { return uiText("Factors") }, icon: 'factors' },
  { view: 'strategies', group: 'objects', get label() { return uiText("Strategies") }, icon: 'strategies' },
  { view: 'research', group: 'objects', get label() { return uiText("Research") }, icon: 'doc' },
  { view: 'knowledge', group: 'objects', get label() { return uiText("Knowledge") }, icon: 'folder' },
  { view: 'runs', group: 'execution', get label() { return uiText("Runs") }, icon: 'runs' },
  { view: 'tuning', group: 'execution', get label() { return uiText("Tuning") }, icon: 'tuning' },
  { view: 'risk-budget', group: 'execution', get label() { return uiText("Risk budget") }, icon: 'params' },
  { view: 'assistant', group: 'support', get label() { return uiText("Assistant") }, icon: 'assistant' },
] as const
const RAIL_GROUPS = ['objects', 'execution'] as const

type RailProps = { route: Route; data: ShellData; narrow: boolean; onSearch: () => void }

/** Glyph and word for a Project's verification state. */
export function verification(valid: boolean) {
  return valid
    ? ({ glyph: 'supported', word: uiText("Verified"), signal: false } as const)
    : ({ glyph: 'error', word: uiText("Needs attention"), signal: true } as const)
}

export function Rail({ route, data, narrow: compact, onSearch }: RailProps) {
  const language = useLanguage()
  const t = (en: string, zh: string) => translate(language, en, zh)
  const [collapsed, setCollapsed] = useState(false)
  const [newIdea, setNewIdea] = useState(false)
  const narrow = compact || collapsed
  const projects = data.workspace?.projects ?? []
  const open = routeProjectId(route)
  const rail = useRef<HTMLElement>(null)
  useSlidingHighlight(rail, { items: 'a.nav, a.railitem', active: 'a.nav.is-on, a.railitem.is-on' })
  const harness = data.workspace?.harness
  const recent = useRecentProjects(open)
  const factors = projects.filter(p => p.library?.factor)
  const recentProjects = [...recent.map(id => factors.find(p => p.id === id)).filter((p): p is NonNullable<typeof p> => !!p), ...[...factors].sort((a,b) => (b.latestRunAt ?? '').localeCompare(a.latestRunAt ?? ''))].filter((p,i,a) => a.findIndex(q => q.id === p.id) === i).slice(0,3)
  const attention = attentionItems(data.workspace).length
  const hosted = isHosted(data.workspace)
  // Until the workspace snapshot arrives the recent list is unknown; reserve the rows it had last time (at most 3)
  // with same-size placeholders so the Workspace navigation below never moves when it fills in.
  const loading = !data.workspace
  const recentRows = useReservedRows('rail-recent', loading ? null : recentProjects.length, 3, 3)
  return (
    <aside ref={rail} data-measure="sidebar" className={narrow ? 'rail is-narrow mo-hl' : 'rail mo-hl'}>
      <a className="brand" href={routeHref({ view: 'factors' })} aria-label={narrow ? uiText("AutoQuant Studio") : undefined}>
        <Mark />
        <span className="brand-text">
          <b>{uiText("AutoQuant Studio")}</b>
          {/* Always present so the title does not move when the workspace name arrives. */}
          <small className="trunc mk" translate="no">{data.workspace?.source.workspace?.name ?? ' '}</small>
        </span>
      </a>
      <nav aria-label={uiText("Sections")}>
        <button type="button" className="rail-new" onClick={() => setNewIdea(true)} aria-label={t('New factor', '新建因子')}><Icon name="plus" /><span>{t('New factor', '新建因子')}</span></button>
        {recentRows > 0 && <div className="railhead" aria-hidden="true">{uiText("Recent")}</div>}
        {(
          <ul className="raildirs" aria-label={uiText("Open recent")}>
            {loading && Array.from({ length: recentRows }, (_, i) => (
              <li key={`reserve-${i}`} aria-hidden="true"><span className="railitem is-reserve" /></li>
            ))}
            {recentProjects.map((p) => (
              <li key={p.id}>
                <a
                  className={p.id === open ? 'railitem is-on' : 'railitem'}
                  href={`${routeHref({ view: 'factor', id: p.id })}&idea=1`}
                  aria-current={p.id === open && route.view === 'project' ? 'page' : undefined}
                  title={uiTemplate("Open {0}", [p.name])}
                >
                  <span className="trunc" translate="no">{p.name}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
        {RAIL_GROUPS.map((group) => (
          <div key={group} className="railgroup" role="group" aria-label={group === 'objects' ? t('Research objects', '研究对象') : t('Execution', '执行')}>
            <div className="railhead" aria-hidden="true">{group === 'objects' ? t('Research objects', '研究对象') : t('Execution', '执行')}</div>
            {LIBRARY_NAV.filter((item) => item.group === group).map((item) => (
              <a key={item.view} className={route.view === item.view ? 'nav is-on' : 'nav'} href={routeHref({ view: item.view })} aria-current={route.view === item.view ? 'page' : undefined}>
                <Icon name={item.icon} />
                <span className="nav-label">{t(item.label, ({ factors: '因子', strategies: '策略', runs: '运行记录', tuning: '调优', research: '研究课题', knowledge: '资料库', 'risk-budget': '风险预算' } as Record<string, string>)[item.view] ?? item.label)}</span>
                <span className="nav-short">{t(item.label, ({ factors: '因子', strategies: '策略', runs: '运行', tuning: '调优', research: '课题', knowledge: '资料', 'risk-budget': '风险' } as Record<string, string>)[item.view] ?? item.label)}</span>
                <span className="nav-idx mk" aria-hidden="true">{String(LIBRARY_NAV.indexOf(item) + 1).padStart(2, '0')}</span>
              </a>
            ))}
          </div>
        ))}
      </nav>
      <button type="button" className="rail-collapse" onClick={() => setCollapsed(v => !v)} aria-label={collapsed ? uiText("Expand sidebar") : uiText("Collapse sidebar")} aria-expanded={!narrow} disabled={compact} title={compact ? uiText("The sidebar is compact at this viewport width.") : undefined}><i className="rail-collapse-box"><Icon name={narrow ? 'expand' : 'collapse'} /></i><span>{uiText("Collapse")}</span></button>
      <nav className="railbottom" aria-label={t('Support', '辅助')}>
        <div className="railhead" aria-hidden="true">{t('Support', '辅助')}</div>
        {!hosted && <a className={route.view === 'assistant' ? 'nav is-on' : 'nav'} href={routeHref({ view: 'assistant' })} aria-current={route.view === 'assistant' ? 'page' : undefined}>
          <Icon name="assistant" />
          <span className="nav-label">{t('Assistant', '助手')}</span>
          <span className="nav-short">{t('Assistant', '助手')}</span>
        </a>}
        <a className={route.view === 'attention' ? 'nav is-on' : 'nav'} href={routeHref({ view: 'attention' })} aria-current={route.view === 'attention' ? 'page' : undefined}>
          <Icon name="attention" />
          <span className="nav-label">{t('Attention', '待处理')}</span>
          <span className="nav-short">{t('Attention', '待处理')}</span>
          {data.workspace && <span className={attention > 0 ? 'count mono is-alert' : 'count mono'}>{attention}</span>}
        </a>
        <a className={route.view === 'settings' ? 'nav is-on' : 'nav'} href={routeHref({ view: 'settings' })} aria-current={route.view === 'settings' ? 'page' : undefined}>
          <Icon name="settings" />
          <span className="nav-label">{t('Settings', '设置')}</span>
          <span className="nav-short">{t('Settings', '设置')}</span>
        </a>
      </nav>
      <button type="button" className="search" onClick={onSearch} aria-keyshortcuts="Control+K" aria-label={uiText("Search")}>
        <Icon name="search" /><span>{t('Search', '搜索')}</span><kbd>{uiText("Ctrl K")}</kbd>
      </button>
      <button type="button" className="search" onClick={() => setLanguage(language === 'en' ? 'zh' : 'en')} aria-label="Switch language / 切换语言"><Icon name="globe" /><span translate="no">{language === 'en' ? 'English' : '中文'}</span><em className="lang" translate="no">{language === 'en' ? '中文' : 'English'}</em></button>
      <div className="railfoot">
        {/* Always one line: an empty footer that filled in when the snapshot arrived pushed the bottom navigation up. */}
        <span className="mono" translate="no">
          {harness ? `AQ ${harness.version}${harness.commit ? `@${harness.commit.slice(0, 7)}` : ''}${harness.dirty ? '+dirty' : ''}` : ' '}
        </span>
      </div>
      <NewIdeaDialog open={newIdea} onClose={() => setNewIdea(false)} />
    </aside>
  )
}

/** Phone navigation: the same sections as a bottom tab bar. */
export function TabBar({ route, data }: { route: Route; data: ShellData }) {
  const language = useLanguage()
  const hosted = isHosted(data.workspace)
  const labels: Record<string, string> = { Assistant: '助手', Factors: '因子', Strategies: '策略', Runs: '运行', Tuning: '调优', Research: '课题', Knowledge: '资料', Attention: '待处理', Settings: '设置' }
  const attention = attentionItems(data.workspace).length
  const tab = (view: 'projects' | 'attention' | 'settings' | (typeof LIBRARY_NAV)[number]['view'], label: string, icon: IconName, badge?: ReactNode) => (
    <a key={view} className={route.view === view ? 'tab is-on' : 'tab'} href={routeHref({ view })} aria-current={route.view === view ? 'page' : undefined}>
      <Icon name={icon} />
      <span className="nav-label">{language === 'zh' ? labels[label] ?? label : label}</span>
      <span className="nav-short">{language === 'zh' ? labels[label] ?? label : label}</span>
      {uiValue(badge)}
    </a>
  )
  return (
    <nav className="tabbar" aria-label={uiText("Sections")}>
      {LIBRARY_NAV.filter((item) => !(hosted && item.view === 'assistant')).map((item) => tab(item.view, item.label, item.icon))}
      {tab('attention', 'Attention', 'attention', attention > 0 ? <span className="pending mono">{attention}</span> : null)}
      {tab('settings', 'Settings', 'settings')}
      <button type="button" className="tab" onClick={() => setLanguage(language === 'en' ? 'zh' : 'en')} aria-label="Switch language / 切换语言">{language === 'en' ? '中文' : uiText("EN")}</button>
    </nav>
  )
}

