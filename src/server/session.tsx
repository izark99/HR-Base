import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useI18n } from '../i18n/context'
import { Banner } from '../ui/Banner'
import { Button } from '../ui/Button'
import { TextField } from '../ui/TextField'
import { ApiError, type Api, type Me } from './api'
import { SessionContext, type Session } from './context'


type State = { status: 'probing' } | { status: 'down' } | { status: 'anonymous' } | { status: 'in'; me: Me }

/** Asks the server who is signed in before anything else shows. `api` null is local mode: children render at once. */
export function SessionGate({ api, children }: { api: Api | null; children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'probing' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!api) return
    let live = true
    api.me().then(
      (me) => live && setState(me ? { status: 'in', me } : { status: 'anonymous' }),
      () => live && setState({ status: 'down' }),
    )
    return () => {
      live = false
    }
  }, [api, attempt])
  const probe = () => {
    setState({ status: 'probing' })
    setAttempt((n) => n + 1)
  }
  const signOut = useCallback(async () => {
    await api?.logout().catch(() => undefined)
    setState({ status: 'anonymous' })
  }, [api])
  const session = useMemo<Session | null>(() => (api && state.status === 'in' ? { me: state.me, api, signOut } : null), [api, state, signOut])

  if (!api) return <>{children}</>
  if (state.status === 'probing') return <AuthShell><p className="muted" role="status">…</p></AuthShell>
  if (state.status === 'down') return <Down onRetry={probe} />
  if (state.status === 'anonymous') return <SignIn api={api} onDone={(me) => setState({ status: 'in', me })} />
  if (state.me.must_change) return <ChangePassword api={api} onDone={() => setState({ status: 'in', me: { ...state.me, must_change: false } })} />
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>
}

function AuthShell({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  return (
    <div className="auth">
      <div className="auth-box">
        <div className="brand"><i>HR</i><span>{t('app.title')}</span></div>
        {children}
      </div>
    </div>
  )
}

function Down({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n()
  return (
    <AuthShell>
      <Banner tone="err"><b>{t('auth.down')}</b> {t('auth.downHint')}</Banner>
      <Button onClick={onRetry}>{t('auth.retry')}</Button>
    </AuthShell>
  )
}

const failure = (e: unknown, fallback: string) => (e instanceof ApiError && e.status !== 0 ? e.message : fallback)

function SignIn({ api, onDone }: { api: Api; onDone: (me: Me) => void }) {
  const { t } = useI18n()
  const [user, setUser] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr('')
    api.login(user.trim(), pw).then(onDone, (x: unknown) => { setErr(failure(x, t('auth.down'))); setBusy(false) })
  }
  return (
    <AuthShell>
      <form className="stack" onSubmit={submit}>
        <h1 className="h1">{t('auth.signIn')}</h1>
        <p className="small muted">{t('auth.privacy')}</p>
        {err ? <Banner tone="err">{err}</Banner> : null}
        <TextField label={t('auth.username')} value={user} onChange={setUser} autoFocus />
        <TextField label={t('auth.password')} value={pw} onChange={setPw} secret="current" />
        <Button type="submit" variant="primary" disabled={busy || user.trim() === '' || pw === ''}>{busy ? t('auth.signingIn') : t('auth.signIn')}</Button>
      </form>
    </AuthShell>
  )
}

function ChangePassword({ api, onDone }: { api: Api; onDone: () => void }) {
  const { t } = useI18n()
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [err, setErr] = useState('')
  const mismatch = again !== '' && again !== next
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    setErr('')
    api.changePassword(cur, next).then(onDone, (x: unknown) => setErr(failure(x, t('auth.down'))))
  }
  return (
    <AuthShell>
      <form className="stack" onSubmit={submit}>
        <h1 className="h1">{t('auth.newPassword')}</h1>
        <p className="small muted">{t('auth.newPasswordHint')}</p>
        {err ? <Banner tone="err">{err}</Banner> : null}
        <TextField label={t('auth.temporary')} value={cur} onChange={setCur} secret="current" autoFocus />
        <TextField label={t('auth.newPassword')} value={next} onChange={setNext} secret="new" />
        <TextField label={t('auth.repeat')} value={again} onChange={setAgain} secret="new" error={mismatch ? t('auth.mismatch') : undefined} />
        <Button type="submit" variant="primary" disabled={next.length < 10 || next !== again || cur === ''}>{t('auth.save')}</Button>
      </form>
    </AuthShell>
  )
}
