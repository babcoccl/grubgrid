import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link } from 'react-router'

import { api, errorMessage } from '../api/client'
import { useAuth } from '../auth/AuthContext'

const INVITE_EXPIRY_HOURS = 168

function HealthBadge() {
  const { data: ready, isPending } = useQuery({
    queryKey: ['health-ready'],
    queryFn: async () => (await api.GET('/api/v1/health/ready')).response.ok,
    refetchInterval: 30_000,
    retry: false,
  })
  const [dot, text] = isPending
    ? ['bg-zinc-400', 'Checking API…']
    : ready
      ? ['bg-emerald-500', 'API online']
      : ['bg-red-500', 'API unavailable']
  return (
    <span
      role="status"
      className="inline-flex items-center gap-2 rounded-full border border-zinc-200 px-3 py-1 text-xs font-medium dark:border-zinc-800"
    >
      <span className={`size-2 rounded-full ${dot}`} aria-hidden="true" />
      {text}
    </span>
  )
}

function InviteCard() {
  const queryClient = useQueryClient()
  const [email, setEmail] = useState('')
  const [copied, setCopied] = useState(false)
  const invitesKey = ['invites']

  const invites = useQuery({
    queryKey: invitesKey,
    queryFn: async () => (await api.GET('/api/v1/households/invites')).data ?? [],
  })
  const refresh = () => queryClient.invalidateQueries({ queryKey: invitesKey })

  const create = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST('/api/v1/households/invites', {
        body: { invited_email: email.trim() || null, expires_in_hours: INVITE_EXPIRY_HOURS },
      })
      if (!data) throw new Error(errorMessage(error))
      return `${window.location.origin}/register?invite=${encodeURIComponent(data.invite_token)}`
    },
    onSuccess: () => {
      setEmail('')
      setCopied(false)
      return refresh()
    },
  })
  const revoke = useMutation({
    mutationFn: (invite_id: string) =>
      api.DELETE('/api/v1/households/invites/{invite_id}', { params: { path: { invite_id } } }),
    onSuccess: () => {
      // The displayed link may be the one just revoked; never leave a dead link copyable.
      create.reset()
      return refresh()
    },
  })

  const submit = (event: FormEvent) => {
    event.preventDefault()
    create.mutate()
  }
  const copy = async () => {
    if (!create.data) return
    await navigator.clipboard.writeText(create.data)
    setCopied(true)
  }

  return (
    <section className="card" aria-labelledby="invite-heading">
      <h2 id="invite-heading" className="font-semibold">
        Invite Household Member
      </h2>
      <p className="muted mt-1 text-sm">
        Generate a one-time link for another adult. Links expire after {INVITE_EXPIRY_HOURS / 24}{' '}
        days.
      </p>
      <form onSubmit={submit} className="mt-4 flex flex-col gap-2 sm:flex-row">
        <label htmlFor="invite-email" className="sr-only">
          Restrict invite to email (optional)
        </label>
        <input
          id="invite-email"
          type="email"
          className="input"
          placeholder="Restrict to email (optional)"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <button type="submit" disabled={create.isPending} className="btn btn-primary shrink-0">
          Generate Invite Link
        </button>
      </form>
      {create.error && (
        <p role="alert" className="error-banner mt-3">
          {create.error.message}
        </p>
      )}
      {create.data && (
        <div className="mt-3 flex gap-2">
          <label htmlFor="invite-link" className="sr-only">
            Invite link
          </label>
          <input
            id="invite-link"
            readOnly
            className="input font-mono text-xs"
            value={create.data}
            onFocus={(event) => event.target.select()}
          />
          <button type="button" onClick={copy} className="btn btn-secondary shrink-0">
            {copied ? (
              <Check className="size-4" aria-hidden="true" />
            ) : (
              <Copy className="size-4" aria-hidden="true" />
            )}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      )}

      <h3 className="mt-5 text-sm font-medium">Active invites</h3>
      {invites.data?.length ? (
        <ul className="mt-2 divide-y divide-zinc-200 dark:divide-zinc-800">
          {invites.data.map((invite) => (
            <li key={invite.id} className="flex items-center justify-between gap-3 py-2 text-sm">
              <span>
                {invite.invited_email ?? 'Anyone with the link'}
                <span className="muted block text-xs">
                  Expires {new Date(invite.expires_at).toLocaleDateString()}
                </span>
              </span>
              <button
                type="button"
                onClick={() => revoke.mutate(invite.id)}
                disabled={revoke.isPending}
                className="btn btn-secondary px-2.5 py-1.5"
              >
                <Trash2 className="size-4" aria-hidden="true" />
                Revoke
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted mt-2 text-sm">No active invites.</p>
      )}
    </section>
  )
}

export function DashboardPage() {
  const { session } = useAuth()
  if (!session) return null
  const { user, household, members, role } = session

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Welcome to {household.name}</h1>
          <p className="muted mt-1 text-sm">
            Signed in as <span className="font-medium">{user.display_name}</span>
            <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800 capitalize dark:bg-emerald-950 dark:text-emerald-300">
              {role}
            </span>
          </p>
        </div>
        <HealthBadge />
      </header>

      {household.allergies_confirmed_at === null && (
        <section
          className="card border-emerald-300 bg-emerald-50/60 dark:border-emerald-800 dark:bg-emerald-950/30"
          aria-label="Finish setup"
        >
          <h2 className="font-semibold">Finish setting up {household.name}</h2>
          <p className="muted mt-1 text-sm">
            Two minutes: confirm allergies, pick your stores, and grab starter staples.
          </p>
          <Link to="/onboarding" className="btn btn-primary mt-3 inline-flex">
            Finish setup
          </Link>
        </section>
      )}

      <section className="card" aria-labelledby="members-heading">
        <h2 id="members-heading" className="font-semibold">
          Household Members
        </h2>
        <ul className="mt-2 divide-y divide-zinc-200 dark:divide-zinc-800">
          {members.map((member) => (
            <li key={member.user_id} className="flex items-center justify-between py-2 text-sm">
              <span>
                {member.display_name}
                <span className="muted block text-xs">{member.email}</span>
              </span>
              <span className="muted text-xs capitalize">{member.role}</span>
            </li>
          ))}
        </ul>
      </section>

      {role === 'owner' && <InviteCard />}
    </div>
  )
}
