import type { Label, ReportBlock, ReportValue, SemanticConfig } from '../../config/types'
import { useI18n } from '../../i18n/context'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { Dropdown, type Option } from '../../ui/Dropdown'
import { TextField } from '../../ui/TextField'
import { LAYOUTS, move, valuesFor, withLayout, type Defaults } from './model'

/** Two text fields for a {vi, en} label. */
function LabelFields({ vi, en, value, onChange }: { vi: string; en: string; value: Label; onChange: (l: Label) => void }) {
  return (
    <>
      <TextField label={vi} value={value.vi} onChange={(v) => onChange({ ...value, vi: v })} />
      <TextField label={en} value={value.en} onChange={(v) => onChange({ ...value, en: v })} />
    </>
  )
}

interface Row {
  label: Label
  metric: string
  value?: ReportValue
}

/** A list of label + metric + value rows (the columns of a table or the rows of an items table or KPI list). */
function RowList({ title, add, rows, values, metrics, onChange }: { title: string; add: string; rows: Row[]; values: ReportValue[]; metrics: Option[]; onChange: (rows: Row[]) => void }) {
  const { t } = useI18n()
  const set = (i: number, r: Row) => onChange(rows.map((x, j) => (j === i ? r : x)))
  return (
    <fieldset className="stack">
      <legend className="lbl">{title}</legend>
      {rows.map((r, i) => (
        <div key={i} className="sub-row" role="group" aria-label={`${title} ${i + 1}`}>
          <LabelFields vi={t('report.labelVi')} en={t('report.labelEn')} value={r.label} onChange={(label) => set(i, { ...r, label })} />
          <Dropdown size="sm" label={t('report.metric')} value={r.metric} options={metrics} onChange={(metric) => set(i, { ...r, metric })} />
          <Dropdown
            size="sm"
            label={t('report.value')}
            value={r.value ?? values[0] ?? 'last'}
            options={values.map((v) => ({ value: v, label: t(`report.value.${v}`) }))}
            onChange={(v) => set(i, { ...r, value: v as ReportValue })}
          />
          <div className="row">
            <Button size="sm" variant="ghost" aria-label={`${t('report.moveUp')} ${i + 1}`} disabled={i === 0} onClick={() => onChange(move(rows, i, -1))}>↑</Button>
            <Button size="sm" variant="ghost" aria-label={`${t('report.moveDown')} ${i + 1}`} disabled={i === rows.length - 1} onClick={() => onChange(move(rows, i, 1))}>↓</Button>
            <Button size="sm" variant="ghost" aria-label={`${t('action.remove')} ${i + 1}`} onClick={() => onChange(rows.filter((_, j) => j !== i))}>{t('action.remove')}</Button>
          </div>
        </div>
      ))}
      <div className="row">
        <Button size="sm" onClick={() => onChange([...rows, { label: { vi: 'Cột', en: 'Column' }, metric: metrics[0]?.value ?? '', value: values[0] ?? 'last' }])}>{add}</Button>
      </div>
    </fieldset>
  )
}

export function BlockEditor({ block, onChange, semantic, defaults }: { block: ReportBlock; onChange: (b: ReportBlock) => void; semantic: SemanticConfig; defaults: Defaults }) {
  const { t, label } = useI18n()
  const metrics: Option[] = (semantic.metrics ?? []).map((m) => ({ value: m.id, label: `${label(m.label)} (${m.id})` }))
  const dims: Option[] = (semantic.dimensions ?? []).map((d) => ({ value: d.id, label: `${label(d.label)} (${d.id})` }))
  const set = (patch: Partial<ReportBlock>) => onChange({ ...block, ...patch })

  if (block.type === 'title' || block.type === 'notes') {
    const text = block.text ?? { vi: '', en: '' }
    return <LabelFields vi={t('report.textVi')} en={t('report.textEn')} value={text} onChange={(l) => set({ text: l })} />
  }
  if (block.type === 'data_quality') return <TextField label={t('report.table')} mono value={block.table ?? ''} onChange={(v) => set({ table: v })} />
  if (block.type === 'kpi') {
    return (
      <RowList
        title={t('report.items')}
        add={t('report.addItem')}
        rows={block.items ?? []}
        values={['last', 'window']}
        metrics={metrics}
        onChange={(rows) => set({ items: rows.map((r) => ({ label: r.label, metric: r.metric, value: r.value === 'window' ? 'window' : 'last' })) })}
      />
    )
  }

  const layout = block.layout ?? 'monthly'
  const period = { vi: t('report.period'), en: 'Period' }
  const asLabel = (x: Label | undefined): Label => x ?? { vi: '', en: '' }
  return (
    <div className="stack">
      <TextField label={t('report.table')} mono value={block.table ?? ''} onChange={(v) => set({ table: v })} />
      <Dropdown
        label={t('report.layout')}
        value={layout}
        options={LAYOUTS.map((l) => ({ value: l, label: t(`report.layout.${l}`) }))}
        onChange={(l) => onChange(withLayout(block, l as typeof layout, defaults, { period, value: { vi: t('report.valueHeader'), en: 'Value' } }))}
      />
      {layout !== 'items' ? (
        <Dropdown label={t('report.periodMetric')} value={block.period_metric ?? ''} options={metrics} placeholder={t('metrics.pick')} onChange={(v) => set({ period_metric: v })} />
      ) : null}
      {layout !== 'groups' ? (
        <LabelFields vi={t('report.firstVi')} en={t('report.firstEn')} value={asLabel(block.first_label)} onChange={(l) => set({ first_label: l })} />
      ) : null}
      {layout === 'items' ? <LabelFields vi={t('report.valueVi')} en={t('report.valueEn')} value={asLabel(block.value_label)} onChange={(l) => set({ value_label: l })} /> : null}
      {layout === 'groups' ? (
        <>
          <fieldset className="stack">
            <legend className="lbl">{t('report.dimensions')}</legend>
            {(block.dimensions ?? []).map((d, i) => {
              const all = block.dimensions ?? []
              const setDim = (x: { id: string; label: Label }) => set({ dimensions: all.map((y, j) => (j === i ? x : y)) })
              return (
                <div key={i} className="sub-row" role="group" aria-label={`${t('report.dimensions')} ${i + 1}`}>
                  <LabelFields vi={t('report.labelVi')} en={t('report.labelEn')} value={d.label} onChange={(l) => setDim({ ...d, label: l })} />
                  <Dropdown size="sm" label={t('report.dimension')} value={d.id} options={dims} onChange={(id) => setDim({ ...d, id })} />
                  <div className="row">
                    <Button size="sm" variant="ghost" aria-label={`${t('action.remove')} ${t('report.dimension')} ${i + 1}`} disabled={all.length === 1} onClick={() => set({ dimensions: all.filter((_, j) => j !== i) })}>{t('action.remove')}</Button>
                  </div>
                </div>
              )
            })}
            <div className="row">
              <Button size="sm" onClick={() => set({ dimensions: [...(block.dimensions ?? []), { id: defaults.dimension, label: { vi: 'Nhóm', en: 'Group' } }] })}>{t('report.addDimension')}</Button>
            </div>
          </fieldset>
          <Checkbox checked={block.skip_empty === true} onChange={(v) => set({ skip_empty: v })}>{t('report.skipEmpty')}</Checkbox>
          <Checkbox checked={block.all_bins === true} onChange={(v) => set({ all_bins: v })}>{t('report.allBins')}</Checkbox>
        </>
      ) : null}
      {layout === 'items' ? (
        <RowList
          title={t('report.items')}
          add={t('report.addItem')}
          rows={block.items ?? []}
          values={valuesFor('items')}
          metrics={metrics}
          onChange={(rows) => set({ items: rows.map((r) => ({ label: r.label, metric: r.metric, value: r.value === 'window' ? 'window' : 'last' })) })}
        />
      ) : (
        <RowList title={t('report.columns')} add={t('report.addColumn')} rows={block.columns ?? []} values={valuesFor(layout)} metrics={metrics} onChange={(rows) => set({ columns: rows })} />
      )}
    </div>
  )
}
