import { useEffect, useState } from 'react'
import { Link, Navigate } from 'react-router'

import { AuthCard, authLinkClass } from './AuthCard'
import { useAuth } from './AuthContext'
import { clearSessionExpired, isSessionExpired } from './sessionExpired'

export function LoginPage() {
  const { session, login } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [sessionExpired] = useState(isSessionExpired)

  useEffect(clearSessionExpired, [])

  if (session) return <Navigate to="/" replace />

  const submit = async () => {
    setPending(true)
    setError(null)
    try {
      await login({ email, password })
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <AuthCard
      title="Sign in"
      submitLabel="Sign in"
      pending={pending}
      error={error}
      onSubmit={submit}
      footer={
        <>
          New here?{' '}
          <Link to="/register" className={authLinkClass}>
            Create an account
          </Link>
        </>
      }
    >
      {sessionExpired && (
        <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          Your session expired — please sign in again.
        </p>
      )}
      <div>
        <label htmlFor="email" className="label">
          Email
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          required
          className="input"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>
      <div>
        <label htmlFor="password" className="label">
          Password
        </label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          className="input"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>
    </AuthCard>
  )
}
