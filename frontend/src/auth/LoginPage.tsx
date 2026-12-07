import { useState } from 'react'
import { Link, Navigate } from 'react-router'

import { AuthCard, authLinkClass } from './AuthCard'
import { useAuth } from './AuthContext'

export function LoginPage() {
  const { session, login } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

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
