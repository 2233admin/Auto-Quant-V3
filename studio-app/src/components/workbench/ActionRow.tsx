import { uiValue } from '../../i18n'
import { useId, type ReactNode } from 'react'
import '../../actions/actions.css'
import './workbench.css'

/** A button is either enabled, or disabled WITH a reason: `disabled: true` without `disabledReason` does not compile. */
export type ActionButton = {
  label: ReactNode
  /** Accessible name when `label` is an icon. The tooltip defaults to it. */
  ariaLabel?: string
  onClick?: () => void
  /** Renders a link (`<a>`) instead of a button. A link is never disabled. */
  href?: string
  title?: string
  /** `data-surface` id when the button opens a secondary surface (a dialog, panel or popover). */
  surface?: string
} & (
  | { disabled?: false; disabledReason?: undefined; showReason?: undefined; reasonTitle?: undefined }
  | {
      disabled: true
      disabledReason: string
      /** Legacy compatibility only. Every disabled reason is now visible regardless of this flag. */
      showReason?: boolean
      /** Full text for the tooltip when the one-line `disabledReason` is a shortened form of it. */
      reasonTitle?: string
    }
)

/**
 * One `primary` button (a single object, so a second one cannot be passed), quiet `secondary` buttons and a trailing `chip`.
 * Every disabled button carries its reason as tooltip, accessible description and a visible wrapping sentence below the
 * row; `quietReason` keeps the sentence for assistive technology only, when the page already shows the same condition.
 * Disabled buttons stay focusable (aria-disabled) so keyboard users reach the reason.
 */
export function ActionRow({
  primary,
  secondary = [],
  chip,
  align = 'end',
  quietReason = false,
}: {
  /** Optional: a result row that has no primary action (the Factor result card keeps its one primary in the editor card). */
  primary?: ActionButton
  secondary?: ActionButton[]
  chip?: ReactNode
  /** `start` left-aligns the buttons (a row under a selector); default `end` sits them at the right of a pane header. */
  align?: 'start' | 'end'
  /** The page states the blocking condition beside its fix; the reason stays as tooltip and accessible description. */
  quietReason?: boolean
}) {
  const reasonId = useId()
  const disabled = [primary, ...secondary].filter((b): b is ActionButton => !!b?.disabled)
  const shown = disabled[0]
  // Translate each reason before joining; the joined sentence is never a catalogue key.
  const reason = [...new Set(disabled.map(b => uiValue(b.disabledReason)))].join(' ')
  const button = (b: ActionButton, cls: string, key?: number) =>
    b.href && !b.disabled ? (
      <a key={key} className={`abtn ${cls}`} href={b.href} aria-label={b.ariaLabel} title={b.title ?? b.ariaLabel}>
        {uiValue(b.label)}
      </a>
    ) : (
    <button
      key={key}
      type="button"
      className={`abtn ${cls}`}
      data-surface={b.surface}
      aria-label={b.ariaLabel}
      aria-disabled={b.disabled || undefined}
      aria-describedby={b.disabled ? reasonId : undefined}
      title={b.disabled ? `${b.ariaLabel ? `${b.ariaLabel}: ` : ''}${uiValue(b.reasonTitle ?? b.disabledReason)}` : b.title ?? b.ariaLabel}
      onClick={b.disabled ? undefined : b.onClick}
    >
      {uiValue(b.label)}
    </button>
    )
  return (
    <div className={`wb-actions${align === 'start' ? ' wb-actions--start' : ''}`}>
      <div className="wb-actions-row">
        {primary && button(primary, 'abtn--primary')}
        {secondary.map((b, i) => button(b, 'abtn--quiet', i))}
        {chip && <span className="wb-actions-chip">{chip}</span>}
      </div>
      {reason && (
        <p id={reasonId} className={quietReason ? 'sr-only' : 'wb-actions-reason'} title={shown?.disabled ? shown.reasonTitle ?? reason : reason}>
          {uiValue(reason)}
        </p>
      )}
    </div>
  )
}
