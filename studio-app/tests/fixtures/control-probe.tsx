import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { Button, Checkbox, DateField, DateRange, DateTimeField, Select } from '../../src/components/ui'
import { setLanguage } from '../../src/i18n'
import '../../src/design/tokens.css'
import '../../src/components/ui/ui.css'

const options = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta', disabled: true },
  { value: 'c', label: 'Copper' },
  { value: 'z', label: 'Zinc' },
]

function ProbeForm({ modal = false }: { modal?: boolean }) {
  const id = modal ? 'modal' : 'desk'
  const [changes, setChanges] = useState<string[]>([])
  const [submits, setSubmits] = useState(0)
  const [checked, setChecked] = useState(false)
  const change = (value: string) => setChanges(previous => [...previous, value])
  return <form id={id} onSubmit={event => { event.preventDefault(); setSubmits(n => n + 1) }}>
    <Button>Leave list</Button>
    {/* Paint containment clips even position:fixed descendants. An option below this row must still receive the click. */}
    <div style={{ contain: 'paint', overflow: 'hidden', height: 'var(--control-md)' }}>
      <label htmlFor={`${id}-choice`}>{modal ? 'Dialog choice' : 'Desk choice'}</label>
      <Select id={`${id}-choice`} name="choice" value={changes.at(-1) ?? 'a'} onChange={change} options={options} />
    </div>
    {!modal && <>
      <label htmlFor="include">Include evidence</label>
      <Checkbox id="include" name="include" checked={checked} onChange={e => setChecked(e.target.checked)} />
      <Select aria-label="Locked choice" name="locked" value="z" onChange={change} options={options} disabled />
      <DateField aria-label="Trading day" name="day" required min="2026-03-01" max="2026-03-31" defaultValue="2026-03-15" />
      <DateTimeField aria-label="Cutoff" name="cutoff" min="2026-03-15T09:00" max="2026-03-15T16:00" step={900} defaultValue="2026-03-15T12:30" />
      <DateRange start={{ name: 'start', 'aria-label': 'Start', defaultValue: '2026-03-01', readOnly: true }}
        end={{ name: 'end', 'aria-label': 'End', defaultValue: '2026-03-31', disabled: true }} />
    </>}
    <output data-changes>{JSON.stringify(changes)}</output>
    <output data-submits>{submits}</output>
    <Button type="submit">Apply</Button>
  </form>
}

function Probe() {
  const dialog = useRef<HTMLDialogElement>(null)
  return <>
    <ProbeForm />
    <Button onClick={() => dialog.current?.showModal()}>Open dialog</Button>
    <dialog ref={dialog} aria-label="Control dialog"><ProbeForm modal /></dialog>
  </>
}

// Stand in only for the native OS picker: a denied request must leave the field usable.
export const pickerCalls: string[] = []
HTMLInputElement.prototype.showPicker = function () {
  pickerCalls.push(this.name)
  throw new DOMException('Native picker unavailable', 'NotAllowedError')
}
setLanguage('en')
const root = createRoot(document.body.appendChild(document.createElement('main')))
flushSync(() => root.render(<Probe />))
