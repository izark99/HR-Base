import { useI18n } from '../../i18n/context'
import { AreaField, TextField } from '../../ui/TextField'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { Dropdown } from '../../ui/Dropdown'
import { listToText, setKey, textToList, type Field, type Json } from './model'

interface Props {
  fields: Field[]
  value: Json
  onChange: (v: Json) => void
}

/** Settings panel body: renders the fields of one step type from its field spec. */
export function StepForm({ fields, value, onChange }: Props) {
  const { t } = useI18n()
  return (
    <div className="stack">
      {fields.map((f) => {
        const current = value[f.key]
        switch (f.kind) {
          case 'text':
            return <TextField key={f.key} label={t(f.label)} mono={f.mono ?? false} value={current === undefined || current === null ? '' : String(current)} onChange={(v) => onChange(setKey(value, f.key, v))} />
          case 'sql':
            return <AreaField key={f.key} label={t(f.label)} mono rows={4} value={typeof current === 'string' ? current : ''} onChange={(v) => onChange(setKey(value, f.key, v))} />
          case 'int':
            return (
              <TextField
                key={f.key}
                label={t(f.label)}
                value={typeof current === 'number' ? String(current) : ''}
                onChange={(v) => {
                  if (v === '') onChange(setKey(value, f.key, undefined))
                  else if (/^\d{1,4}$/.test(v)) onChange(setKey(value, f.key, Number(v)))
                }}
              />
            )
          case 'list':
            return <AreaField key={f.key} label={t(f.label)} value={listToText(current)} onChange={(v) => onChange(setKey(value, f.key, textToList(v)))} />
          case 'bool':
            return (
              <Checkbox key={f.key} checked={current === true} onChange={(v) => onChange(setKey(value, f.key, v))}>
                {t(f.label)}
              </Checkbox>
            )
          case 'enum':
            return (
              <Dropdown
                key={f.key}
                label={t(f.label)}
                value={typeof current === 'string' ? current : ''}
                options={f.options.map((o) => ({ value: o.value, label: t(o.label) }))}
                onChange={(v) => onChange(setKey(value, f.key, v))}
              />
            )
          case 'rows': {
            const items = (Array.isArray(current) ? current : []) as Json[]
            const set = (next: Json[]) => onChange(setKey(value, f.key, next))
            return (
              <div key={f.key} className="stack" role="group" aria-label={t(f.label)}>
                <span className="lbl caption muted">{t(f.label)}</span>
                {items.map((item, i) => (
                  <div key={i} className="sub-row">
                    <StepForm fields={f.item} value={item} onChange={(v) => set(items.map((x, j) => (j === i ? v : x)))} />
                    <Button size="sm" variant="ghost" onClick={() => set(items.filter((_, j) => j !== i))}>
                      {t('pipeline.field.removeItem')}
                    </Button>
                  </div>
                ))}
                <Button size="sm" onClick={() => set([...items, { ...f.blank }])}>
                  {t('pipeline.field.add')}
                </Button>
              </div>
            )
          }
        }
      })}
    </div>
  )
}
