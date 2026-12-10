import { fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../i18n/I18nProvider'
import { MultiSelect } from './MultiSelect'

const VALUES = ['Sales', 'Office', 'Factory', 'Warehouse']
function Harness({ start = [] as string[], onChange = undefined as ((v: string[]) => void) | undefined }) {
  const [v, setV] = useState(start)
  return (
    <I18nProvider>
      <MultiSelect label="Sector" options={VALUES} value={v} onChange={(x) => { setV(x); onChange?.(x) }} />
    </I18nProvider>
  )
}
const trigger = () => screen.getByRole('combobox', { name: /Sector/ })
const open = () => fireEvent.click(trigger())
const opts = () => screen.getAllByRole('option').map((o) => o.textContent)

describe('MultiSelect', () => {
  it('shows "All" when nothing is selected, and also when everything is selected (never "4 selected")', () => {
    const { unmount } = render(<Harness />)
    expect(trigger().textContent).toContain('Tất cả')
    unmount()
    render(<Harness start={VALUES} />)
    expect(trigger().textContent).toContain('Tất cả')
    expect(trigger().textContent).not.toMatch(/\d/)
  })

  it('one value shows its name, several show a count', () => {
    const { unmount } = render(<Harness start={['Sales']} />)
    expect(trigger().textContent).toContain('Sales')
    unmount()
    render(<Harness start={['Sales', 'Office']} />)
    expect(trigger().textContent).toContain('2 đã chọn')
  })

  it('opens with a search field focused; clicking options toggles them and the popup stays open', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    open()
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Tìm' }))
    fireEvent.click(screen.getByRole('option', { name: 'Office' }))
    fireEvent.click(screen.getByRole('option', { name: 'Factory' }))
    expect(onChange).toHaveBeenLastCalledWith(['Office', 'Factory'])
    expect(screen.getByRole('option', { name: 'Office' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.click(screen.getByRole('option', { name: 'Office' }))
    expect(onChange).toHaveBeenLastCalledWith(['Factory'])
    expect(screen.getByRole('listbox')).toBeTruthy()
  })

  it('search filters the list (case and accent insensitive) and says when nothing matches; clear search restores', () => {
    render(<Harness />)
    open()
    const search = screen.getByRole('textbox', { name: 'Tìm' })
    fireEvent.change(search, { target: { value: 'OFF' } })
    expect(opts()).toEqual(['Office'])
    fireEvent.change(search, { target: { value: 'zzz' } })
    expect(screen.getByText('Không có kết quả')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Xoá ô tìm' }))
    expect(opts()).toEqual(VALUES)
  })

  it('Select all and Clear act on the values shown by the search', () => {
    const onChange = vi.fn()
    render(<Harness start={['Warehouse']} onChange={onChange} />)
    open()
    fireEvent.change(screen.getByRole('textbox', { name: 'Tìm' }), { target: { value: 'o' } })
    // Office, Factory, Warehouse contain "o"; Sales does not
    fireEvent.click(screen.getByRole('button', { name: 'Chọn tất cả' }))
    expect(onChange).toHaveBeenLastCalledWith(['Warehouse', 'Office', 'Factory'])
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ chọn' }))
    expect(onChange).toHaveBeenLastCalledWith([])
  })

  it('keyboard: arrows move, Enter toggles, Esc closes and returns focus to the trigger', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    trigger().focus()
    fireEvent.keyDown(trigger(), { key: 'ArrowDown' })
    const search = screen.getByRole('textbox', { name: 'Tìm' })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onChange).toHaveBeenLastCalledWith(['Office'])
    fireEvent.keyDown(search, { key: 'ArrowUp' })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onChange).toHaveBeenLastCalledWith(['Office', 'Sales'])
    fireEvent.keyDown(search, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(document.activeElement).toBe(trigger())
  })

  it('a click outside closes it', () => {
    render(<Harness />)
    open()
    fireEvent.mouseDown(document.body)
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('is a listbox marked multiselectable with a checkbox mark per option, no native input checkbox', () => {
    const { container } = render(<Harness start={['Sales']} />)
    open()
    expect(screen.getByRole('listbox').getAttribute('aria-multiselectable')).toBe('true')
    expect(within(screen.getByRole('option', { name: 'Sales' })).getByTestId('mark').className).toContain('on')
    expect(container.querySelectorAll('input[type=checkbox], input[type=search], select')).toHaveLength(0)
  })
})
