import { useMemo, useState } from 'react'
import type { Label, ReportConfig, SemanticConfig } from '../../config/types'
import { useI18n } from '../../i18n/context'
import { LANGS, type Lang } from '../../i18n/i18n'
import type { RenderedSheet, RenderedTable } from '../../report/tables'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { DataTable } from '../../ui/DataTable'
import { Dialog } from '../../ui/Dialog'
import { Dropdown } from '../../ui/Dropdown'
import { TextField } from '../../ui/TextField'
import { BlockEditor } from './BlockEditor'
import { allProblems, BLOCK_TYPES, move, newBlock, newSheet, sheetSummary, type BlockType } from './model'

export interface ReportScreenProps {
  value: ReportConfig
  onChange: (v: ReportConfig) => void
  semantic: SemanticConfig
  /** Evaluates the report on the loaded year in the data worker; null when no year is loaded. */
  onPreview: (report: ReportConfig, lang: Lang) => Promise<RenderedSheet[] | null>
}

const PREVIEW_ROWS = 6
type Removing = { kind: 'sheet' | 'block'; id: string } | null
type Preview = { state: 'idle' } | { state: 'running' } | { state: 'none' } | { state: 'failed'; message: string } | { state: 'ok'; sheets: RenderedSheet[] }

function PreviewTable({ table }: { table: RenderedTable }) {
  const columns = table.headers.map((h, i) => ({ key: `c${i}`, header: h || `#${i + 1}`, numeric: table.rows.some((r) => typeof r[i] === 'number') }))
  const rows = table.rows.slice(0, PREVIEW_ROWS).map((r) => Object.fromEntries(r.map((v, i) => [`c${i}`, v])))
  return <DataTable label={table.name} columns={columns} rows={rows} />
}

export function ReportScreen({ value, onChange, semantic, onPreview }: ReportScreenProps) {
  const { t, label, lang } = useI18n()
  const sheets = useMemo(() => value.sheets ?? [], [value.sheets])
  const [sheetAt, setSheetAt] = useState(0)
  const [blockAt, setBlockAt] = useState(0)
  const [reportLang, setReportLang] = useState<Lang>(lang)
  const [removing, setRemoving] = useState<Removing>(null)
  const [typed, setTyped] = useState('')
  const [preview, setPreview] = useState<Preview>({ state: 'idle' })

  const si = Math.min(sheetAt, Math.max(0, sheets.length - 1))
  const sheet = sheets[si]
  const blocks = sheet?.blocks ?? []
  const bi = Math.min(blockAt, Math.max(0, blocks.length - 1))
  const block = blocks[bi]
  const problems = useMemo(() => allProblems(value, semantic, reportLang), [value, semantic, reportLang])
  const defaults = { metric: semantic.metrics?.[0]?.id ?? '', dimension: semantic.dimensions?.[0]?.id ?? '' }
  const labels = { title: { vi: t('report.newBlockTitle'), en: 'Title' }, column: { vi: t('report.newColumn'), en: 'Column' }, period: { vi: t('report.period'), en: 'Period' } }

  const setSheets = (next: NonNullable<ReportConfig['sheets']>) => {
    onChange({ ...value, sheets: next })
    setPreview({ state: 'idle' })
  }
  const setSheet = (patch: Partial<NonNullable<typeof sheet>>) => sheet && setSheets(sheets.map((s, i) => (i === si ? { ...s, ...patch } : s)))
  const setBlocks = (next: typeof blocks) => setSheet({ blocks: next })
  const setConfidential = (patch: Partial<Label>) => {
    onChange({ ...value, confidential_label: { vi: '', en: '', ...value.confidential_label, ...patch } })
  }

  const addSheet = () => {
    setSheets([...sheets, newSheet(value, { vi: t('report.newSheet'), en: 'New sheet' })])
    setSheetAt(sheets.length)
    setBlockAt(0)
  }
  const addBlock = (type: BlockType) => {
    if (!sheet) return
    setBlocks([...blocks, newBlock(value, type, labels, defaults)])
    setBlockAt(blocks.length)
  }
  const confirmRemove = () => {
    if (!removing) return
    if (removing.kind === 'sheet') {
      setSheets(sheets.filter((s) => s.id !== removing.id))
      setSheetAt(Math.max(0, si - 1))
      setBlockAt(0)
    } else {
      setBlocks(blocks.filter((b) => b.id !== removing.id))
      setBlockAt(Math.max(0, bi - 1))
    }
    setRemoving(null)
    setTyped('')
  }
  const runPreview = async () => {
    setPreview({ state: 'running' })
    try {
      const out = await onPreview(value, reportLang)
      setPreview(out === null ? { state: 'none' } : { state: 'ok', sheets: out })
    } catch (e) {
      setPreview({ state: 'failed', message: e instanceof Error ? e.message : String(e) })
    }
  }
  const shown = preview.state === 'ok' ? preview.sheets.find((s) => s.id === sheet?.id) : undefined

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="h1">{t('report.title')}</h1>
          <p className="small muted sub">{t('report.subtitle')}</p>
        </div>
        <div className="row">
          <Button disabled={problems.length > 0 || preview.state === 'running'} onClick={() => void runPreview()}>
            {preview.state === 'running' ? t('report.previewing') : t('report.preview')}
          </Button>
          <Button onClick={addSheet}>{t('report.addSheet')}</Button>
        </div>
      </div>
      {problems.length > 0 ? (
        <Banner tone="warn">
          <b>{t('report.problems')}</b>
          <ul>
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Banner>
      ) : null}

      <div className="split2">
        <div className="stack">
          <Card title={t('report.sheets')} subtitle={`${sheets.length}`}>
            {sheets.length === 0 ? <p className="small muted">{t('report.noSheets')}</p> : null}
            <div className="list" role="listbox" aria-label={t('report.sheets')}>
              {sheets.map((s, i) => {
                const sum = sheetSummary(s)
                return (
                  <div
                    key={s.id}
                    role="option"
                    aria-selected={i === si}
                    tabIndex={0}
                    className={`it${i === si ? ' on' : ''}`}
                    onClick={() => { setSheetAt(i); setBlockAt(0) }}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSheetAt(i); setBlockAt(0) } }}
                  >
                    <span className="caption muted">{i + 1}</span>
                    <div className="grow">
                      <div className="small"><b>{label(s.title)}</b></div>
                      <div className="caption muted">{sum.tables} / {sum.other} · {t('report.sheetSummary')}</div>
                    </div>
                  </div>
                )
              })}
            </div>
            <p className="caption muted"><b>{t('report.fixedSheets')}</b> · {t('report.fixedNote')}</p>
          </Card>

          {sheet ? (
            <Card
              title={`${t('report.blocks')}: ${label(sheet.title)}`}
              subtitle={`${blocks.length}`}
              actions={
                <Dropdown size="sm" label={t('report.addBlock')} value="" placeholder={t('report.addBlock')} options={BLOCK_TYPES.map((x) => ({ value: x, label: t(`report.type.${x}`) }))} onChange={(v) => addBlock(v as BlockType)} />
              }
            >
              {blocks.length === 0 ? <p className="small muted">{t('report.noBlocks')}</p> : null}
              <div className="list" role="listbox" aria-label={t('report.blocks')}>
                {blocks.map((b, i) => (
                  <div
                    key={b.id}
                    role="option"
                    aria-selected={i === bi}
                    tabIndex={0}
                    className={`it${i === bi ? ' on' : ''}`}
                    onClick={() => setBlockAt(i)}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setBlockAt(i) } }}
                  >
                    <div className="grow">
                      <div className="small"><b>{t(`report.type.${b.type}`)}</b></div>
                      <div className="caption muted mono">{b.table ?? b.id}</div>
                    </div>
                  </div>
                ))}
              </div>
              {block ? (
                <div className="row">
                  <Button size="sm" variant="ghost" aria-label={t('report.moveUp')} disabled={bi === 0} onClick={() => { setBlocks(move(blocks, bi, -1)); setBlockAt(bi - 1) }}>↑</Button>
                  <Button size="sm" variant="ghost" aria-label={t('report.moveDown')} disabled={bi === blocks.length - 1} onClick={() => { setBlocks(move(blocks, bi, 1)); setBlockAt(bi + 1) }}>↓</Button>
                  <Button size="sm" variant="ghost" onClick={() => setRemoving({ kind: 'block', id: block.id })}>{t('action.remove')}</Button>
                </div>
              ) : null}
            </Card>
          ) : null}

          {preview.state !== 'idle' ? (
            <Card title={t('report.previewTitle')} subtitle={t('report.previewHint')}>
              {preview.state === 'running' ? <p className="small muted">{t('report.previewing')}</p> : null}
              {preview.state === 'none' ? <Banner tone="warn">{t('report.noData')}</Banner> : null}
              {preview.state === 'failed' ? <Banner tone="err"><b>{t('report.previewFailed')}</b>: {preview.message}</Banner> : null}
              {shown ? shown.blocks.flatMap((b, i) => (b.kind === 'table' ? [<PreviewTable key={i} table={b} />] : [])) : null}
            </Card>
          ) : null}
        </div>

        <div className="stack">
          <Card title={t('report.report')}>
            <div className="stack">
              <Dropdown label={t('report.language')} value={reportLang} options={LANGS.map((l) => ({ value: l, label: l === 'vi' ? t('lang.vi') : t('lang.en') }))} onChange={(v) => setReportLang(v as Lang)} />
              <TextField label={t('report.confidentialVi')} value={value.confidential_label?.vi ?? ''} onChange={(v) => setConfidential({ vi: v })} />
              <TextField label={t('report.confidentialEn')} value={value.confidential_label?.en ?? ''} onChange={(v) => setConfidential({ en: v })} />
            </div>
          </Card>
          {sheet ? (
            <Card title={`${t('report.sheet')}: ${label(sheet.title)}`} actions={<Button size="sm" variant="ghost" onClick={() => setRemoving({ kind: 'sheet', id: sheet.id })}>{t('action.remove')}</Button>}>
              <div className="stack">
                <TextField label={t('report.sheetId')} mono value={sheet.id} disabled onChange={() => undefined} />
                <TextField label={t('report.titleVi')} value={sheet.title.vi} onChange={(v) => setSheet({ title: { ...sheet.title, vi: v } })} />
                <TextField label={t('report.titleEn')} value={sheet.title.en} onChange={(v) => setSheet({ title: { ...sheet.title, en: v } })} />
                <div className="row">
                  <Button size="sm" variant="ghost" aria-label={`${t('report.moveUp')} ${t('report.sheet')}`} disabled={si === 0} onClick={() => { setSheets(move(sheets, si, -1)); setSheetAt(si - 1) }}>↑</Button>
                  <Button size="sm" variant="ghost" aria-label={`${t('report.moveDown')} ${t('report.sheet')}`} disabled={si === sheets.length - 1} onClick={() => { setSheets(move(sheets, si, 1)); setSheetAt(si + 1) }}>↓</Button>
                </div>
              </div>
            </Card>
          ) : null}
          {block ? (
            <Card title={`${t('report.block')}: ${t(`report.type.${block.type}`)}`} subtitle={block.id}>
              <BlockEditor block={block} semantic={semantic} defaults={defaults} onChange={(b) => setBlocks(blocks.map((x, i) => (i === bi ? b : x)))} />
            </Card>
          ) : null}
        </div>
      </div>

      {removing ? (
        <Dialog title={removing.kind === 'sheet' ? t('report.removeSheetTitle') : t('report.removeBlockTitle')} onClose={() => { setRemoving(null); setTyped('') }}>
          <p className="small">{t('report.removeBody')}</p>
          <TextField label={`${t('report.typeId')}: ${removing.id}`} value={typed} onChange={setTyped} />
          <div className="row">
            <Button onClick={() => { setRemoving(null); setTyped('') }}>{t('action.cancel')}</Button>
            <Button variant="danger" disabled={typed !== removing.id} onClick={confirmRemove}>{t('action.remove')}</Button>
          </div>
        </Dialog>
      ) : null}
    </div>
  )
}
