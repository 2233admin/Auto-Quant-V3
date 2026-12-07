import { uiText } from '../i18n'
import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { codeLines, type CodeLine } from './codeTokens'
import './codefield.css'

/** One highlighted line. Its tokens follow from its text and the string state it starts in, so an unchanged line is not redrawn. */
const HighlightLine = memo(
  function HighlightLine({ line }: { line: CodeLine }) {
    return (
      <>
        {line.tokens.map((t, i) => (t.kind ? <span key={i} className={`cf-tk-${t.kind}`}>{t.text}</span> : t.text))}
        {'\n'}
      </>
    )
  },
  (a, b) => a.line.text === b.line.text && a.line.carry === b.line.carry,
)

/**
 * A real textarea with a line-number gutter and Python highlighting drawn under its transparent text. Tab inserts four
 * spaces; press Esc, then Tab, to leave the field. No editor library: the gutter and the highlight layer are moved with
 * the textarea's scroll offsets, and while an IME composes, the textarea shows its own text and the layer steps aside.
 */
export function CodeField({
  label,
  value,
  onChange,
  readOnly = false,
  rows = 16,
  describedBy,
}: {
  label: string
  value: string
  onChange: (next: string) => void
  readOnly?: boolean
  rows?: number
  describedBy?: string
}) {
  const area = useRef<HTMLTextAreaElement>(null)
  const gutterBox = useRef<HTMLDivElement>(null)
  const numbers = useRef<HTMLDivElement>(null)
  const layer = useRef<HTMLDivElement>(null)
  const code = useRef<HTMLPreElement>(null)
  const escaped = useRef(false)
  const hint = useId()
  const [focused, setFocused] = useState(false)
  const [composing, setComposing] = useState(false)
  const lines = useMemo(() => codeLines(value), [value])
  const count = lines.length
  const gutter = useMemo(() => Array.from({ length: count }, (_, i) => <span key={i}>{i + 1}</span>), [count])

  /**
   * Follow the textarea: shift the gutter and the highlight by its scroll offsets (a transform has no scroll limit, so
   * the last line stays aligned when a horizontal scrollbar shortens the textarea), and clip both to its client box so
   * nothing draws over its scrollbars.
   */
  const follow = useCallback(() => {
    const el = area.current
    if (!el) return
    if (code.current) code.current.style.transform = `translate(${-el.scrollLeft}px, ${-el.scrollTop}px)`
    if (numbers.current) numbers.current.style.transform = `translateY(${-el.scrollTop}px)`
    if (gutterBox.current) gutterBox.current.style.height = `${el.clientHeight}px`
    if (layer.current) {
      layer.current.style.width = `${el.clientWidth}px`
      layer.current.style.height = `${el.clientHeight}px`
    }
  }, [])
  useLayoutEffect(follow, [value, follow])
  useEffect(() => {
    const el = area.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(follow)
    observer.observe(el)
    return () => observer.disconnect()
  }, [follow])

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly) return
    if (event.key === 'Escape') {
      escaped.current = true
      return
    }
    if (event.key !== 'Tab' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) {
      escaped.current = false
      return
    }
    if (escaped.current) {
      escaped.current = false
      return // let focus move on
    }
    event.preventDefault()
    const el = event.currentTarget
    const { selectionStart: from, selectionEnd: to } = el
    const next = `${value.slice(0, from)}    ${value.slice(to)}`
    onChange(next)
    requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = from + 4
    })
  }

  return (
    <div
      className={`cf${readOnly ? ' is-readonly' : ''}${focused ? ' is-focused' : ''}${composing ? ' is-composing' : ''}`}
      style={{ '--cf-digits': Math.max(2, String(count).length) } as CSSProperties}
    >
      <div className="cf-box">
        <textarea
          ref={area}
          className="cf-area mono"
          aria-label={label}
          aria-describedby={[hint, describedBy].filter(Boolean).join(' ')}
          value={value}
          rows={rows}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          readOnly={readOnly}
          translate="no"
          onChange={(event) => onChange(event.target.value)}
          onKeyDown={onKeyDown}
          onScroll={follow}
          onCompositionStart={() => setComposing(true)}
          onCompositionEnd={() => setComposing(false)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false)
            setComposing(false)
            escaped.current = false
          }}
        />
        <div className="cf-hl" ref={layer} aria-hidden="true">
          <pre className="cf-hl-code mono" ref={code} translate="no">
            {lines.map((line, i) => <HighlightLine key={i} line={line} />)}
          </pre>
        </div>
        <div className="cf-gutter mono" ref={gutterBox} aria-hidden="true">
          <div className="cf-gutter-in" ref={numbers}>{gutter}</div>
        </div>
      </div>
      <p id={hint} className={readOnly ? 'cf-hint small faint' : 'sr-only'}>
        {readOnly ? uiText("Read-only.") : uiText("Tab inserts 4 spaces. Press Esc, then Tab, to leave the field.")}
      </p>
    </div>
  )
}
