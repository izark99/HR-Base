import { useEffect, useState, type FormEvent } from 'react';
import { api, type Me } from './lib/api';
import { StoreProvider, useStore } from './lib/store';
import type { Mapping } from './lib/types';
import { defaultMapping } from './lib/defaultMapping';
import { Empty, MonthSelect, MultiSelect } from './components/ui';
import { DataPage } from './pages/DataPage';
import { Overview } from './pages/Overview';
import { Headcount } from './pages/Headcount';
import { Movement } from './pages/Movement';
import { Compensation } from './pages/Compensation';
import { Benchmark } from './pages/Benchmark';
import { Quality } from './pages/Quality';
import { Admin } from './pages/Admin';

const DEV_BYPASS = import.meta.env.DEV && import.meta.env.VITE_NO_AUTH;
type Page = 'data' | 'overview' | 'headcount' | 'movement' | 'comp' | 'bench' | 'quality' | 'admin';
const NAV: { id: Page; label: string; icon: string }[] = [
  { id: 'data', label: 'Data', icon: '⇪' }, { id: 'overview', label: 'Overview', icon: '◧' }, { id: 'headcount', label: 'Headcount', icon: '☷' },
  { id: 'movement', label: 'Movement', icon: '⇄' }, { id: 'comp', label: 'Compensation', icon: '◈' }, { id: 'bench', label: 'Mercer benchmark', icon: '≋' }, { id: 'quality', label: 'Data quality', icon: '✓' },
];

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(DEV_BYPASS ? { username: 'dev', role: 'admin', must_change: false } : undefined);
  const [mapping, setMapping] = useState<Mapping | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { if (!DEV_BYPASS) api.me().then(setMe).catch(() => setMe(null)); }, []);
  useEffect(() => {
    if (me && !me.must_change && !DEV_BYPASS) api.getMapping().then(r => setMapping(r.mapping ? { ...defaultMapping(), ...(r.mapping as Mapping) } : null)).catch(() => setMapping(null));
  }, [me]);
  if (me === undefined) return <div className="auth"><span className="muted">Loading…</span></div>;
  if (!me) return <Login onDone={setMe} />;
  if (me.must_change) return <ChangePassword onDone={() => setMe({ ...me, must_change: false })} />;
  return <StoreProvider key={me.username + (mapping ? 'm' : '0')} initialMapping={mapping}>
    <Shell me={me} theme={theme} setTheme={setTheme} onLogout={async () => { if (!DEV_BYPASS) await api.logout(); setMe(null); setMapping(null); }} />
  </StoreProvider>;
}

function Login({ onDone }: { onDone: (m: Me) => void }) {
  const [u, setU] = useState(''); const [p, setP] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => { e.preventDefault(); setBusy(true); setErr(''); try { onDone(await api.login(u.trim(), p)); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); } };
  return <div className="auth"><form onSubmit={submit}>
    <div className="brand" style={{ padding: 0 }}><b>HR</b> HR Analytics</div>
    <div><h1>Sign in</h1><p className="muted">Uploaded files are processed in your browser and are never sent to the server.</p></div>
    {err && <div className="banner err" role="alert">{err}</div>}
    <label className="field">Username<input autoFocus autoComplete="username" value={u} onChange={e => setU(e.target.value)} required /></label>
    <label className="field">Password<input type="password" autoComplete="current-password" value={p} onChange={e => setP(e.target.value)} required /></label>
    <button className="btn primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
  </form></div>;
}
function ChangePassword({ onDone }: { onDone: () => void }) {
  const [c, setC] = useState(''); const [n, setN] = useState(''); const [n2, setN2] = useState(''); const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => { e.preventDefault(); if (n !== n2) return setErr('Passwords do not match'); try { await api.changePassword(c, n); onDone(); } catch (x) { setErr((x as Error).message); } };
  return <div className="auth"><form onSubmit={submit}>
    <div><h1>Set a new password</h1><p className="muted">Your password was set by an administrator. Choose your own (10+ characters).</p></div>
    {err && <div className="banner err" role="alert">{err}</div>}
    <label className="field">Current (temporary) password<input type="password" value={c} onChange={e => setC(e.target.value)} required /></label>
    <label className="field">New password<input type="password" autoComplete="new-password" value={n} onChange={e => setN(e.target.value)} required minLength={10} /></label>
    <label className="field">Repeat new password<input type="password" autoComplete="new-password" value={n2} onChange={e => setN2(e.target.value)} required minLength={10} /></label>
    <button className="btn primary">Save password</button>
  </form></div>;
}

function Shell({ me, theme, setTheme, onLogout }: { me: Me; theme: string; setTheme: (t: 'light' | 'dark') => void; onLogout: () => void }) {
  const [page, setPage] = useState<Page>('data');
  const { periods, filter, setFilter, model, version } = useStore();
  const hasData = periods.length > 0;
  const sectors = [...new Set(model.hc.map(r => r.sector))].sort(); const depts = [...new Set(model.hc.filter(r => !filter.sectors.length || filter.sectors.includes(r.sector)).map(r => r.dept))].sort();
  void version;
  const nav = me.role === 'admin' ? [...NAV, { id: 'admin' as Page, label: 'Admin', icon: '⚙' }] : NAV;
  const Page = { data: DataPage, overview: Overview, headcount: Headcount, movement: Movement, comp: Compensation, bench: Benchmark, quality: Quality, admin: Admin }[page];
  return <div className="app">
    <aside className="side">
      <div className="brand"><b>HR</b> HR Analytics</div>
      <nav className="nav">{nav.map(n => <button key={n.id} className={page === n.id ? 'on' : ''} onClick={() => setPage(n.id)}><span aria-hidden>{n.icon}</span>{n.label}</button>)}</nav>
      <div className="foot"><span className="muted">{me.username} · {me.role}</span>
        <button className="btn sm" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</button>
        <button className="btn sm" onClick={onLogout}>Sign out</button></div>
    </aside>
    <main className="main">
      {hasData && page !== 'data' && page !== 'admin' && <div className="filters">
        <MonthSelect label="From" value={filter.from} options={periods} onChange={v => setFilter({ from: v, to: v > filter.to ? v : filter.to })} />
        <MonthSelect label="To" value={filter.to} options={periods} onChange={v => setFilter({ to: v, from: v < filter.from ? v : filter.from })} />
        <MultiSelect label="Sector" options={sectors} value={filter.sectors} onChange={v => setFilter({ sectors: v, depts: [] })} />
        <MultiSelect label="Dept" options={depts} value={filter.depts} onChange={v => setFilter({ depts: v })} />
      </div>}
      {!hasData && page !== 'data' && page !== 'admin' ? <Empty>No data loaded yet. Go to <b>Data</b> and upload the processed _data tables (HC, HQ, SL, OI, IN, SS).</Empty> : <Page />}
    </main>
  </div>;
}
