import { useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router'

import { AuthCard, authLinkClass } from './AuthCard'
import { useAuth } from './AuthContext'

export function RegisterPage() {
  const { session, register } = useAuth()
  const [searchParams] = useSearchParams()
  const inviteToken = searchParams.get('invite')
  const invited = inviteToken !== null
  const [form, setForm] = useState({ displayName: '', householdName: '', email: '', password: '' })
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  if (session) {
    // Brand-new households go straight into the onboarding wizard; invited
    // members (or households that already confirmed allergies) land on This Week.
    if (!invited && !session.household.allergies_confirmed_at) {
      return <Navigate to="/onboarding" replace />
    }
    return <Navigate to="/" replace />
  }

  const field = (name: keyof typeof form) => ({
    id: name,
    className: 'input',
    value: form[name],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      setForm({ ...form, [name]: event.target.value }),
  })

  const submit = async () => {
    setPending(true)
    setError(null)
    try {
      await register({
        email: form.email,
        password: form.password,
        display_name: form.displayName.trim(),
        household_name: invited ? null : form.householdName.trim() || null,
        invite_token: inviteToken,
      })
    } catch (caught) {
      setError((caught as Error).message)
    } finally {
      setPending(false)
    }
  }

  return (
    <AuthCard
      title="Create your account"
      submitLabel={invited ? 'Join household' : 'Create account'}
      pending={pending}
      error={error}
      onSubmit={submit}
      footer={
        <>
          Already have an account?{' '}
          <Link to="/login" className={authLinkClass}>
            Sign in
          </Link>
        </>
      }
    >
      {invited && (
        <p
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
        >
          You've been invited to join a household
        </p>
      )}
      <div>
        <label htmlFor="displayName" className="label">
          Display name
        </label>
        <input {...field('displayName')} autoComplete="name" required maxLength={120} />
      </div>
      {!invited && (
        <div>
          <label htmlFor="householdName" className="label">
            Household name <span className="muted font-normal">(optional)</span>
          </label>
          <input {...field('householdName')} maxLength={120} />
        </div>
      )}
      <div>
        <label htmlFor="email" className="label">
          Email
        </label>
        <input {...field('email')} type="email" autoComplete="email" required />
      </div>
      <div>
        <label htmlFor="password" className="label">
          Password
        </label>
        <input
          {...field('password')}
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          aria-describedby="password-hint"
        />
        <p id="password-hint" className="muted mt-1 text-xs">
          At least 8 characters.
        </p>
      </div>
    </AuthCard>
  )
}
