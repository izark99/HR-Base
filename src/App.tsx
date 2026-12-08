import { useMemo, useRef, useState } from 'react'
import { DEFAULT_LOOKUP_IDS, DEFAULT_PIPELINE } from './config/presets/pipeline'
import type { PipelineConfig } from './config/types'
import { useI18n } from './i18n/context'
import { PipelineScreen, type Lookups } from './screens/pipeline/PipelineScreen'
import { createDataClient, type DataClient } from './workers/data-client'

const emptyLookups = (): Lookups => Object.fromEntries(DEFAULT_LOOKUP_IDS.map((id) => [id, []]))

/** Application shell. Only the pipeline screen exists so far; the other screens arrive in later phases. */
export function App({ makeClient = createDataClient }: { makeClient?: () => DataClient } = {}) {
  const { t, lang, setLang } = useI18n()
  const [pipeline, setPipeline] = useState<PipelineConfig>(DEFAULT_PIPELINE)
  const [lookups, setLookups] = useState<Lookups>(emptyLookups)
  const client = useRef<DataClient | null>(null)
  const preview = useMemo(
    () => async (file: File, sourceId: string) => {
      client.current ??= makeClient()
      return client.current.previewFile(file, pipeline.sources ?? [], lookups, sourceId)
    },
    [pipeline, lookups, makeClient],
  )
  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          <i>HR</i>
          <span>{t('app.title')}</span>
        </div>
        <div className="nav-group">{t('nav.configure')}</div>
        <nav className="nav" aria-label={t('nav.configure')}>
          <a href="#pipeline" className="on" aria-current="page">
            {t('nav.pipeline')}
          </a>
        </nav>
      </aside>
      <main className="main">
        <header className="topbar">
          <button type="button" className="btn sm" aria-label={t('lang.switch')} onClick={() => setLang(lang === 'vi' ? 'en' : 'vi')}>
            {lang === 'vi' ? t('lang.en') : t('lang.vi')}
          </button>
        </header>
        <PipelineScreen value={pipeline} onChange={setPipeline} lookups={lookups} onLookups={setLookups} onPreview={preview} />
      </main>
    </div>
  )
}
