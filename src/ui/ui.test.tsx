import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Button } from './Button'
import { Checkbox } from './Checkbox'
import { Dialog } from './Dialog'
import { DataTable } from './DataTable'
import { Dropdown } from './Dropdown'
import { TextField } from './TextField'

const OPTIONS = [
  { value: 'a', label: 'Alpha' },
  { value: 'b', label: 'Beta' },
  { value: 'c', label: 'Gamma' },
]
function Harness({ onChange = () => undefined }: { onChange?: (v: string) => void }) {
  const [v, setV] = useState('a')
  return (
    <Dropdown
      label="Letter"
      value={v}
      options={OPTIONS}
      onChange={(x) => {
        setV(x)
        onChange(x)
      }}
    />
  )
}

describe('Button', () => {
  it('uses the two sizes and the variants as classes, and type=button by default', () => {
    render(
      <>
        <Button>md</Button>
        <Button size="sm" variant="primary">
          sm
        </Button>
      </>,
    )
    expect(screen.getByText('md').className).toBe('btn')
    expect(screen.getByText('sm').className).toBe('btn sm primary')
    expect(screen.getByText('md').getAttribute('type')).toBe('button')
  })
})

describe('Checkbox', () => {
  it('is a button with role checkbox that toggles', () => {
    const on = vi.fn()
    render(<Checkbox checked={false} onChange={on}>Trim</Checkbox>)
    const cb = screen.getByRole('checkbox', { name: 'Trim' })
    expect(cb.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(cb)
    expect(on).toHaveBeenCalledWith(true)
    expect(document.querySelector('input[type=checkbox]')).toBeNull()
  })
})

describe('TextField', () => {
  it('has a label above and an error below', () => {
    render(<TextField label="Name" value="x" onChange={() => undefined} error="Required" />)
    expect(screen.getByLabelText('Name')).toBeTruthy()
    expect(screen.getByText('Required')).toBeTruthy()
    expect(screen.getByLabelText('Name').getAttribute('aria-invalid')).toBe('true')
  })
})

describe('Dropdown', () => {
  it('shows the current label and opens a listbox on click', () => {
    render(<Harness />)
    const box = screen.getByRole('combobox', { name: /Letter/ })
    expect(box.textContent).toBe('Alpha')
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.click(box)
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Alpha', 'Beta', 'Gamma'])
    expect(screen.getByRole('option', { name: 'Alpha' }).getAttribute('aria-selected')).toBe('true')
  })
  it('arrows move, Enter picks, Esc closes without picking', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const box = screen.getByRole('combobox')
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('b')
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(screen.getByRole('listbox')).toBeTruthy()
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(onChange).toHaveBeenCalledTimes(1)
  })
  it('typing jumps to the option that starts with the typed text', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const box = screen.getByRole('combobox')
    fireEvent.keyDown(box, { key: 'g' })
    fireEvent.keyDown(box, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('c')
  })
  it('clicking outside closes it and clicking an option picks it', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.click(screen.getByRole('combobox'))
    fireEvent.click(screen.getByRole('option', { name: 'Gamma' }))
    expect(onChange).toHaveBeenCalledWith('c')
  })
  it('there is no native select anywhere', () => {
    render(<Harness />)
    expect(document.querySelector('select')).toBeNull()
  })
})

describe('Dialog', () => {
  it('closes on Escape and moves focus inside', () => {
    const onClose = vi.fn()
    render(
      <Dialog title="Remove" onClose={onClose}>
        <TextField label="Name" value="" onChange={() => undefined} />
        <Button>OK</Button>
      </Dialog>,
    )
    expect(screen.getByRole('dialog', { name: 'Remove' })).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByLabelText('Name'))
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })
  it('keeps Tab inside', () => {
    render(
      <Dialog title="T" onClose={() => undefined}>
        <Button>One</Button>
        <Button>Two</Button>
      </Dialog>,
    )
    const two = screen.getByText('Two')
    two.focus()
    fireEvent.keyDown(two, { key: 'Tab' })
    expect(document.activeElement).toBe(screen.getByText('One'))
  })
})

describe('DataTable', () => {
  it('right-aligns numbers and leaves null cells empty', () => {
    render(<DataTable label="t" columns={[{ key: 'a', header: 'A' }, { key: 'n', header: 'N', numeric: true }]} rows={[{ a: 'x', n: 1234.5 }, { a: null, n: null }]} />)
    expect(screen.getByRole('table', { name: 't' })).toBeTruthy()
    expect(screen.getByText('1,234.5').className).toBe('r')
    expect(screen.getAllByRole('row')).toHaveLength(3)
  })
})
