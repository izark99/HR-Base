import { useCallback, useEffect, useState } from 'react'
import { useI18n } from '../../i18n/context'
import type { Api, AuditEntry, UserRow } from '../../server/api'
import { Badge } from '../../ui/Badge'
import { Banner } from '../../ui/Banner'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Dialog } from '../../ui/Dialog'
import { Dropdown } from '../../ui/Dropdown'
import { TextField } from '../../ui/TextField'

export interface UsersScreenProps {
  api: Pick<Api, 'users' | 'createUser' | 'updateUser' | 'deleteUser' | 'audit'>
  /** Signed-in username, so the table can mark the own account. */
  self: string
}
type Ask = { kind: 'create' } | { kind: 'reset'; user: UserRow } | { kind: 'delete'; user: UserRow } | null

export function UsersScreen({ api, self }: UsersScreenProps) {
  const { t, lang } = useI18n()
  const [users, setUsers] = useState<UserRow[] | null>(null)
  const [audit, setAudit] = useState<AuditEntry[]>([])
  const [error, setError] = useState('')
  const [ask, setAsk] = useState<Ask>(null)
  const [name, setName] = useState('')
  const [pw, setPw] = useState('')
  const [role, setRole] = useState<'admin' | 'user'>('user')
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState('')
  const [tick, setTick] = useState(0)

  useEffect(() => {
    let live = true
    Promise.all([api.users(), api.audit()]).then(
      ([u, a]) => {
        if (!live) return
        setUsers(u)
        setAudit(a.slice(0, 50))
      },
      (e: unknown) => live && (setUsers([]), setError(e instanceof Error ? e.message : String(e))),
    )
    return () => {
      live = false
    }
  }, [api, tick])
  const refresh = useCallback(() => setTick((n) => n + 1), [])
  const close = () => {
    setAsk(null)
    setName('')
    setPw('')
    setRole('user')
    setDialogError('')
  }
  // The server owns the rules (last admin, own account, 10+ character passwords): its message is shown as it is
  const act = async (work: () => Promise<unknown>, inDialog: boolean) => {
    setBusy(true)
    setError('')
    setDialogError('')
    try {
      await work()
      close()
      refresh()
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e)
      if (inDialog) setDialogError(m)
      else setError(m)
    } finally {
      setBusy(false)
    }
  }
  const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }) : t('users.never'))
  const status = (u: UserRow) => (u.status === 'locked' ? <Badge tone="fail">{t('users.locked')}</Badge> : u.must_change ? <Badge tone="info">{t('users.mustChange')}</Badge> : <Badge tone="pass">{t('users.active')}</Badge>)

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1 className="h1">{t('users.title')}</h1>
          <p className="small muted sub">{users ? `${users.length} ${t('users.accounts')}` : ''}</p>
        </div>
        <div className="row">
          <Button variant="primary" onClick={() => setAsk({ kind: 'create' })}>{t('users.create')}</Button>
        </div>
      </div>
      {error ? <Banner tone="err">{error}</Banner> : null}
      <Card title={t('users.title')}>
        {users === null ? (
          <div className="stack" aria-busy="true">{[0, 1, 2].map((i) => <span className="bone" key={i} style={{ height: 'var(--control-md)' }} />)}</div>
        ) : (
          <div className="tbl-wrap">
            <table aria-label={t('users.title')}>
              <thead>
                <tr><th>{t('auth.username')}</th><th>{t('users.role')}</th><th>{t('users.status')}</th><th>{t('users.lastLogin')}</th><th /></tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>{u.username}{u.username === self ? <> <Badge tone="accent">{t('users.you')}</Badge></> : null}</td>
                    <td>{u.role === 'admin' ? t('users.admin') : t('users.user')}</td>
                    <td>{status(u)}</td>
                    <td>{when(u.last_login)}</td>
                    <td className="r">
                      <Button size="sm" variant="ghost" aria-label={`${t('users.reset')} ${u.username}`} onClick={() => setAsk({ kind: 'reset', user: u })}>{t('users.reset')}</Button>
                      <Button size="sm" variant="ghost" aria-label={`${u.status === 'locked' ? t('users.unlock') : t('users.lock')} ${u.username}`} disabled={busy} onClick={() => void act(() => api.updateUser(u.id, { status: u.status === 'locked' ? 'active' : 'locked' }), false)}>{u.status === 'locked' ? t('users.unlock') : t('users.lock')}</Button>
                      <Button size="sm" variant="ghost" aria-label={`${u.role === 'admin' ? t('users.makeUser') : t('users.makeAdmin')} ${u.username}`} disabled={busy} onClick={() => void act(() => api.updateUser(u.id, { role: u.role === 'admin' ? 'user' : 'admin' }), false)}>{u.role === 'admin' ? t('users.makeUser') : t('users.makeAdmin')}</Button>
                      <Button size="sm" variant="ghost" aria-label={`${t('users.delete')} ${u.username}`} onClick={() => setAsk({ kind: 'delete', user: u })}>{t('users.delete')}</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card title={t('users.audit')} subtitle={t('users.auditHint')}>
        {audit.length === 0 ? (
          <p className="small muted">{t('users.noAudit')}</p>
        ) : (
          <div className="tbl-wrap dense">
            <table aria-label={t('users.audit')}>
              <thead><tr><th>{t('users.when')}</th><th>{t('users.actor')}</th><th>{t('users.action')}</th><th>{t('users.detail')}</th></tr></thead>
              <tbody>
                {audit.map((a) => <tr key={a.id}><td>{when(a.at)}</td><td>{a.actor}</td><td className="mono">{a.action}</td><td>{a.detail}</td></tr>)}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {ask?.kind === 'create' ? (
        <Dialog title={t('users.create')} onClose={close}>
          <div className="stack">
            <TextField label={t('auth.username')} value={name} onChange={setName} autoFocus />
            <TextField label={t('users.temp')} value={pw} onChange={setPw} secret="new" />
            <Dropdown label={t('users.role')} value={role} options={[{ value: 'user', label: t('users.user') }, { value: 'admin', label: t('users.admin') }]} onChange={(v) => setRole(v === 'admin' ? 'admin' : 'user')} />
            <p className="caption muted">{t('users.tempHint')}</p>
            {dialogError ? <Banner tone="err">{dialogError}</Banner> : null}
            <div className="row">
              <Button variant="primary" disabled={busy || name.trim() === '' || pw === ''} onClick={() => void act(() => api.createUser(name.trim(), pw, role), true)}>{t('users.create')}</Button>
              <Button variant="ghost" onClick={close}>{t('builder.cancel')}</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
      {ask?.kind === 'reset' ? (
        <Dialog title={`${t('users.reset')}: ${ask.user.username}`} onClose={close}>
          <div className="stack">
            <TextField label={t('users.temp')} value={pw} onChange={setPw} secret="new" autoFocus />
            <p className="caption muted">{t('users.resetHint')}</p>
            {dialogError ? <Banner tone="err">{dialogError}</Banner> : null}
            <div className="row">
              <Button variant="primary" disabled={busy || pw === ''} onClick={() => void act(() => api.updateUser(ask.user.id, { password: pw }), true)}>{t('users.reset')}</Button>
              <Button variant="ghost" onClick={close}>{t('builder.cancel')}</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
      {ask?.kind === 'delete' ? (
        <Dialog title={`${t('users.delete')}: ${ask.user.username}`} onClose={close}>
          <div className="stack">
            <p className="small">{t('users.deleteBody')}</p>
            {dialogError ? <Banner tone="err">{dialogError}</Banner> : null}
            <div className="row">
              <Button variant="danger" disabled={busy} onClick={() => void act(() => api.deleteUser(ask.user.id), true)}>{t('users.delete')}</Button>
              <Button variant="ghost" onClick={close}>{t('builder.cancel')}</Button>
            </div>
          </div>
        </Dialog>
      ) : null}
    </div>
  )
}
