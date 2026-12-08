import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'

export type SelectOption = { value: string; label: string; disabled?: boolean; title?: string; group?: string }
type Props = Omit<ComponentPropsWithoutRef<'button'>, 'value' | 'onChange' | 'children' | 'type'> & {
  options: readonly SelectOption[]; value: string; onChange: (value: string) => void
}

/** A select-only combobox. Focus stays on the trigger; exploring the list never changes the controlled value. */
export function Select({ options, value, onChange, disabled, name, form, className = '', id, ...props }: Props) {
  const uid = useId(), listId = `${uid}-list`, triggerId = id ?? uid
  const trigger = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null)
  const [host, setHost] = useState<Element | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const selected = options.find(o => o.value === value)
  const open = host !== null && !disabled
  const active = options.findIndex(o => o.value === cursor && !o.disabled)
  const begin = (index = options.findIndex(o => o === selected && !o.disabled)) => {
    if (!trigger.current || trigger.current.matches(':disabled')) return
    setCursor((options[index] ?? options.find(o => !o.disabled))?.value ?? null)
    // A body sibling of a native modal is inert, even with a higher z-index.
    setHost(trigger.current.closest('dialog[open]') ?? document.body)
  }
  const close = () => setHost(null)
  const choose = (option?: SelectOption) => {
    if (!option || option.disabled || trigger.current?.matches(':disabled')) return
    close()
    if (option.value !== value) onChange(option.value)
  }
  useEffect(() => { if (disabled) setHost(null) }, [disabled])
  useLayoutEffect(() => {
    const button = trigger.current, popup = list.current
    if (!open || !button || !popup) return
    const place = () => {
      const box = button.getBoundingClientRect()
      const below = Math.max(0, window.innerHeight - box.bottom - 4)
      popup.style.minWidth = `${Math.min(360, box.width)}px`
      popup.style.maxHeight = `${Math.min(320, below)}px`
      popup.style.top = `${box.bottom}px`
      popup.style.left = `${Math.max(0, Math.min(box.left, window.innerWidth - popup.offsetWidth))}px`
    }
    const outside = (event: PointerEvent) => {
      if (!event.composedPath().includes(button) && !event.composedPath().includes(popup)) close()
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(button)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    document.addEventListener('pointerdown', outside, true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      document.removeEventListener('pointerdown', outside, true)
    }
  }, [open])
  useLayoutEffect(() => {
    if (open && active >= 0) document.getElementById(`${uid}-o${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [open, active, uid])

  const keyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    props.onKeyDown?.(event)
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
    const key = event.key
    if (key === 'Tab') { close(); return }
    if (key === 'Escape' && !open) return
    const initial = key.length === 1 && key !== ' ' && !event.altKey
    if (!initial && !['Escape', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(key)) return
    event.preventDefault(); event.stopPropagation()
    if (key === 'Escape') { close(); return }
    if (key === 'Enter' || key === ' ') { if (open) choose(options[active]); else begin(); return }
    const backwards = key === 'ArrowUp' || key === 'End'
    let from = open ? active : options.findIndex(o => o === selected)
    if (key === 'Home' || key === 'End' || from < 0) from = backwards ? options.length : -1
    for (let step = 1; step <= options.length; step++) {
      const i = (from + (backwards ? -step : step) + options.length) % options.length
      const option = options[i]
      if (option.disabled || (initial && !option.label.toLocaleLowerCase().startsWith(key.toLocaleLowerCase()))) continue
      if (open) setCursor(option.value); else begin(i)
      return
    }
  }
  const row = (option: SelectOption, i: number) => <div key={option.value} id={`${uid}-o${i}`} role="option"
    aria-selected={option === selected} aria-disabled={option.disabled || undefined} title={option.title} className="ui-option"
    data-active={i === active || undefined} onPointerMove={() => !option.disabled && setCursor(option.value)} onClick={() => choose(option)}>
    <span>{option.label}</span>{option === selected && <span aria-hidden="true">✓</span>}
  </div>
  const rows = () => {
    const result = []
    for (let i = 0; i < options.length;) {
      const start = i, group = options[i].group
      do { i++ } while (i < options.length && options[i].group === group)
      const items = options.slice(start, i).map((option, n) => row(option, start + n))
      result.push(group ? <div key={start} role="group" aria-label={group}><div className="ui-option-group" aria-hidden="true">{group}</div>{items}</div> : <Fragment key={start}>{items}</Fragment>)
    }
    return result
  }
  return <>
    <button {...props} type="button" ref={trigger} id={triggerId} role="combobox" aria-haspopup="listbox" aria-expanded={open}
      aria-controls={open ? listId : undefined} aria-activedescendant={open && active !== -1 ? `${uid}-o${active}` : undefined}
      disabled={disabled} className={`ui-select ${className}`.trimEnd()} onClick={e => { props.onClick?.(e); if (!e.defaultPrevented) { if (open) close(); else begin() } }}
      onBlur={e => { props.onBlur?.(e); close() }} onKeyDown={keyDown}>
      <span className="ui-select-value">{selected?.label}</span><svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12"><path d="m2.5 4.5 3.5 3 3.5-3" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
    </button>
    {name && <input type="hidden" name={name} form={form} value={selected?.value ?? ''} disabled={disabled || !selected || selected.disabled} />}
    {open && createPortal(<div ref={list} className="ui-listbox" id={listId} role="listbox" aria-labelledby={triggerId}
      onMouseDown={e => e.preventDefault()} onClick={e => e.stopPropagation()}>{rows()}</div>, host)}
  </>
}
