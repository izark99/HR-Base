import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_LOOKUP_IDS, DEFAULT_PIPELINE } from './config/presets/pipeline'
import { DEFAULT_DASHBOARD, DEFAULT_REPORT_LIMIT } from './config/presets/dashboard'
import { DEFAULT_REPORT } from './config/presets/report'
import { DEFAULT_SEMANTIC, SEMANTIC_LOOKUP_IDS } from './config/presets/semantic'
import type { DashboardConfig, PipelineConfig, ReportConfig, SemanticConfig } from './config/types'
import { useI18n } from './i18n/context'
import type { Lang } from './i18n/i18n'
import type { AddFileResult, LibraryEntry } from './library/core'
import { DashboardScreen } from './dashboard/DashboardScreen'
import type { TimeState } from './dashboard/compute'
import type { FilterValue, Query } from './dashboard/session'
import { ReportsScreen } from './screens/reports/ReportsScreen'
import { DataScreen } from './screens/data/DataScreen'
import { MetricsScreen } from './screens/metrics/MetricsScreen'
import { PipelineScreen, type Lookups } from './screens/pipeline/PipelineScreen'
import { ReportScreen } from './screens/report/ReportScreen'
import type { YearData } from './report/contract'
import { runMonthlyUpdate, withLookups } from './report/monthly-run'
import { createDataClient, type DataClient } from './workers/data-client'
import { fromBundle, lookupsFromSemantic, lookupsToSemantic, toBundle, type ConfigParts } from './server/bundle'
import { useSession } from './server/context'
import { useServerConfig } from './server/sync'
import { VersionsScreen } from './screens/versions/VersionsScreen'
import { UsersScreen } from './screens/users/UsersScreen'
import { Badge } from './ui/Badge'
import { downloadFile, XLSX_MIME } from './ui/download'
import { Banner } from './ui/Banner'
import { Button } from './ui/Button'
import { BuilderScreen } from './screens/builder/BuilderScreen'
import { createReportClient, type ReportClient } from './workers/report-client'

const LOOKUP_IDS = [...new Set<string>([...DEFAULT_LOOKUP_IDS, ...SEMANTIC_LOOKUP_IDS])]
const DEFAULT_PARTS: ConfigParts = { pipeline: DEFAULT_PIPELINE, semantic: DEFAULT_SEMANTIC, report: DEFAULT_REPORT, dashboard: DEFAULT_DASHBOARD, i18n: {} }
/** Screens only an admin may open; everyone else lands on the dashboard. */
const ADMIN_ROUTES = ['pipeline', 'metrics', 'report', 'builder', 'versions', 'users']
const emptyLookups = (): Lookups => Object.fromEntries([...new Set<string>([...DEFAULT_LOOKUP_IDS, ...SEMANTIC_LOOKUP_IDS])].map((id) => [id, []]))

/** Application shell. Pipeline and metrics screens exist so far; the others arrive in later phases. */
export function App({ makeClient = createDataClient, makeReportClient = createReportClient }: { makeClient?: () => DataClient; makeReportClient?: () => ReportClient } = {}) {
  const { t, lang, setLang } = useI18n()
  const [pipeline, setPipeline] = useState<PipelineConfig>(DEFAULT_PIPELINE)
  const [lookups, setLookups] = useState<Lookups>(emptyLookups)
  const [semantic, setSemantic] = useState<SemanticConfig>(DEFAULT_SEMANTIC)
  const [report, setReport] = useState<ReportConfig>(DEFAULT_REPORT)
  const [dashboard, setDashboard] = useState<DashboardConfig>(DEFAULT_DASHBOARD)
  const limit = dashboard.report_limit ?? DEFAULT_REPORT_LIMIT
  const session = useSession()
  const admin = !session || session.me.role === 'admin'
  const [i18nConfig, setI18nConfig] = useState(DEFAULT_PARTS.i18n)
  const parts = useMemo<ConfigParts>(() => ({ pipeline, semantic, report, dashboard, i18n: i18nConfig }), [pipeline, semantic, report, dashboard, i18nConfig])
  const apply = useCallback((p: ConfigParts) => {
    setPipeline(p.pipeline)
    setSemantic(p.semantic)
    setLookups(lookupsFromSemantic(p.semantic, LOOKUP_IDS))
    setReport(p.report)
    setDashboard(p.dashboard)
    setI18nConfig(p.i18n)
  }, [])
  const sync = useServerConfig(session, parts, apply, DEFAULT_PARTS)
  // Imported lookup tables are part of the config, so they publish and survive a reload
  const updateLookups = useCallback((next: Lookups) => {
    setLookups(next)
    setSemantic((cur) => lookupsToSemantic(cur, next))
  }, [])
  const configVersion = sync.published?.version ?? null
  const routeOf = () => (window.location.hash === '#dashboard' ? 'dashboard' : window.location.hash === '#reports' ? 'reports' : window.location.hash === '#metrics' ? 'metrics' : window.location.hash === '#report' ? 'report' : window.location.hash === '#builder' ? 'builder' : window.location.hash === '#versions' ? 'versions' : window.location.hash === '#users' ? 'users' : window.location.hash === '#data' ? 'data' : 'pipeline')
  const [rawRoute, setRoute] = useState(routeOf)
  const route = !admin && ADMIN_ROUTES.includes(rawRoute) ? 'dashboard' : rawRoute
  useEffect(() => {
    const on = () => setRoute(routeOf())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  const client = useRef<DataClient | null>(null)
  const check = useMemo(
    () => async () => {
      client.current ??= makeClient()
      return client.current.dryRun(pipeline, semantic)
    },
    [pipeline, semantic, makeClient],
  )
  // Clean tables arrive with the data screen (Phase 3); until then the metric test has nothing to run on.
  const runTest = useMemo(
    () => async (metric: string) => {
      client.current ??= makeClient()
      return client.current.metricTest(semantic, metric, {})
    },
    [semantic, makeClient],
  )
  const reportClient = useRef<ReportClient | null>(null)
  // The years of the last successful monthly update: what the report screen's Preview runs on
  const [loaded, setLoaded] = useState<YearData[]>([])
  const inspect = useMemo(
    () => async (file: File) => {
      client.current ??= makeClient()
      return client.current.inspectReport({ name: file.name, data: await file.arrayBuffer() })
    },
    [makeClient],
  )
  const runUpdate = useMemo(
    () => async (input: { previous: File | null; files: File[] }, progress: Parameters<typeof runMonthlyUpdate>[3]) => {
      client.current ??= makeClient()
      reportClient.current ??= makeReportClient()
      const data = client.current
      const writer = reportClient.current
      const blob = async (f: File) => ({ name: f.name, data: await f.arrayBuffer() })
      const deps = { monthlyRun: data.monthlyRun, reportModel: data.reportModel, write: writer.write }
      const ctx = { pipeline, lookups, semantic, report, lang, configVersion }
      const out = await runMonthlyUpdate(deps, ctx, { previous: input.previous ? await blob(input.previous) : null, files: await Promise.all(input.files.map(blob)) }, progress)
      if (out.reports.length > 0) setLoaded(out.years)
      return out
    },
    [pipeline, lookups, semantic, report, lang, configVersion, makeClient, makeReportClient],
  )
  const previewReport = useMemo(
    () => async (rep: ReportConfig, previewLang: Lang) => {
      const latest = loaded.at(-1)
      if (!latest) return null
      client.current ??= makeClient()
      const model = await client.current.reportModel({ semantic: withLookups(semantic, lookups), report: rep, year: latest, lang: previewLang, configVersion, generatedAt: new Date().toISOString() })
      return model.sheets
    },
    [loaded, semantic, lookups, configVersion, makeClient],
  )
  // Report library (T4.1): read when the screen is first opened, then kept in step with every add and remove
  const [library, setLibrary] = useState<LibraryEntry[] | null>(null)
  const [libraryError, setLibraryError] = useState<string | null>(null)
  const refreshLibrary = useMemo(
    () => async () => {
      client.current ??= makeClient()
      try {
        setLibrary(await client.current.libraryList())
        setLibraryError(null)
      } catch (e) {
        setLibrary([])
        setLibraryError(e instanceof Error ? e.message : String(e))
      }
    },
    [makeClient],
  )
  useEffect(() => {
    if (route === 'reports' && library === null) void refreshLibrary()
  }, [route, library, refreshLibrary])
  const addToLibrary = async (file: File, drop?: number): Promise<AddFileResult> => {
    client.current ??= makeClient()
    try {
      return await client.current.libraryAdd(file, { limit, ...(drop === undefined ? {} : { drop }), configVersion })
    } finally {
      await refreshLibrary()
    }
  }
  const removeFromLibrary = async (year: number) => {
    client.current ??= makeClient()
    try {
      await client.current.libraryRemove(year)
    } finally {
      await refreshLibrary()
    }
  }
  const clearLibrary = async () => {
    client.current ??= makeClient()
    try {
      await client.current.libraryClear()
    } finally {
      await refreshLibrary()
    }
  }
  const loadDashboard = useMemo(
    () => (queries: Query[], l: Lang, filters: FilterValue[], valueDims: string[]) => {
      client.current ??= makeClient()
      return client.current.dashboardRun(withLookups(semantic, lookups), queries, l, filters, valueDims)
    },
    [semantic, lookups, makeClient],
  )
  const exportDashboard = useMemo(
    () => async (format: 'xlsx' | 'csv', time: TimeState) => {
      client.current ??= makeClient()
      const bytes = await client.current.dashboardExport({
        semantic: withLookups(semantic, lookups), dashboard, lang, time: { asOf: time.asOf, view: time.view, compare: time.compare }, format, generatedAt: new Date().toISOString(), configVersion,
      })
      downloadFile(`hr-base-dashboard-${time.asOf}.${format}`, bytes, format === 'csv' ? 'text/csv;charset=utf-8' : XLSX_MIME)
    },
    [semantic, lookups, dashboard, lang, configVersion, makeClient],
  )
  const loadVersion = useMemo(() => async (n: number) => (await session?.api.version(n))?.bundle ?? toBundle(fromBundle(null, DEFAULT_PARTS)), [session])
  const preview = useMemo(
    () => async (file: File, sourceId: string) => {
      client.current ??= makeClient()
      return client.current.previewFile(file, pipeline.sources ?? [], lookups, sourceId)
    },
    [pipeline, lookups, makeClient],
  )
  if (session && sync.load !== 'ready')
    return (
      <div className="auth">
        <div className="auth-box">
          {sync.load === 'failed' ? (
            <>
              <Banner tone="err"><b>{t('auth.configFailed')}</b> {t('auth.downHint')}</Banner>
              <Button onClick={() => window.location.reload()}>{t('auth.retry')}</Button>
            </>
          ) : (
            <p className="muted" role="status">{t('auth.loadingConfig')}</p>
          )}
        </div>
      </div>
    )
  return (
    <div className="app">
      <aside className="side">
        <div className="brand">
          <i>HR</i>
          <span>{t('app.title')}</span>
        </div>
        <div className="nav-group">{t('nav.dashboardGroup')}</div>
        <nav className="nav" aria-label={t('nav.dashboardGroup')}>
          <a href="#dashboard" className={route === 'dashboard' ? 'on' : ''} aria-current={route === 'dashboard' ? 'page' : undefined}>
            {t('nav.dashboard')}
          </a>
          <a href="#reports" className={route === 'reports' ? 'on' : ''} aria-current={route === 'reports' ? 'page' : undefined}>
            {t('nav.reports')}
          </a>
        </nav>
        <div className="nav-group">{admin ? t('nav.configure') : t('nav.tool')}</div>
        <nav className="nav" aria-label={t('nav.configure')}>
          <a href="#data" className={route === 'data' ? 'on' : ''} aria-current={route === 'data' ? 'page' : undefined}>
            {t('nav.data')}
          </a>
          {admin ? (
            <>
            <a href="#pipeline" className={route === 'pipeline' ? 'on' : ''} aria-current={route === 'pipeline' ? 'page' : undefined}>
              {t('nav.pipeline')}
            </a>
            <a href="#metrics" className={route === 'metrics' ? 'on' : ''} aria-current={route === 'metrics' ? 'page' : undefined}>
              {t('nav.metrics')}
            </a>
            <a href="#report" className={route === 'report' ? 'on' : ''} aria-current={route === 'report' ? 'page' : undefined}>
              {t('nav.report')}
            </a>
            <a href="#builder" className={route === 'builder' ? 'on' : ''} aria-current={route === 'builder' ? 'page' : undefined}>
              {t('nav.builder')}
            </a>
              {session ? (
                <>
                  <a href="#versions" className={route === 'versions' ? 'on' : ''} aria-current={route === 'versions' ? 'page' : undefined}>
                    {t('nav.versions')}
                    {sync.draftDiffers ? <> <Badge tone="warn">{t('ver.draft')}</Badge></> : null}
                  </a>
                  <a href="#users" className={route === 'users' ? 'on' : ''} aria-current={route === 'users' ? 'page' : undefined}>
                    {t('nav.users')}
                  </a>
                </>
              ) : null}
            </>
          ) : null}
        </nav>
      </aside>
      <main className="main">
        <header className="topbar">
          {session && admin ? <span className="small muted grow" role="status" title={sync.saveErrors[0] ?? ''}>{sync.save === 'saving' ? t('save.saving') : sync.save === 'saved' ? t('save.saved') : sync.save === 'conflict' ? t('save.conflict') : sync.save === 'invalid' || sync.save === 'failed' ? t('save.failed') : ''}</span> : null}
          {session ? <span className="small muted">{session.me.username}</span> : null}
          {session ? <Button size="sm" variant="ghost" onClick={() => void session.signOut()}>{t('auth.signOut')}</Button> : null}
          <button type="button" className="btn sm" aria-label={t('lang.switch')} onClick={() => setLang(lang === 'vi' ? 'en' : 'vi')}>
            {lang === 'vi' ? t('lang.en') : t('lang.vi')}
          </button>
        </header>
        {route === 'dashboard' ? (
          <DashboardScreen dashboard={dashboard} semantic={semantic} load={loadDashboard} onExport={exportDashboard} />
        ) : route === 'reports' ? (
          <ReportsScreen entries={library} limit={limit} loadError={libraryError} onAdd={addToLibrary} onRemove={removeFromLibrary} onClear={clearLibrary} />
        ) : route === 'data' ? (
          <DataScreen pipeline={pipeline} lookups={lookups} onLookups={updateLookups} onInspect={inspect} onRun={runUpdate} />
        ) : route === 'metrics' ? (
          <MetricsScreen value={semantic} onChange={setSemantic} hasData={false} onRunTest={runTest} onCheck={check} />
        ) : route === 'versions' && session ? (
          <VersionsScreen
            draft={toBundle(parts)}
            published={sync.published}
            save={sync.save}
            saveErrors={sync.saveErrors}
            loadVersions={sync.versions}
            loadVersion={loadVersion}
            check={check}
            onPublish={sync.publish}
            onRollback={sync.rollback}
            onReload={sync.reload}
          />
        ) : route === 'users' && session ? (
          <UsersScreen api={session.api} self={session.me.username} />
        ) : route === 'builder' ? (
          <BuilderScreen value={dashboard} onChange={setDashboard} semantic={semantic} />
        ) : route === 'report' ? (
          <ReportScreen value={report} onChange={setReport} semantic={semantic} onPreview={previewReport} />
        ) : (
          <PipelineScreen value={pipeline} onChange={setPipeline} lookups={lookups} onLookups={updateLookups} onPreview={preview} />
        )}
      </main>
    </div>
  )
}
