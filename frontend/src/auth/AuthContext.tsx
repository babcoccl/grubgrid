import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { createContext, useContext, useEffect, type ReactNode } from 'react'

import { api, errorMessage, setUnauthorizedHandler, type Schemas } from '../api/client'
import { allowWizardDraftWrites, blockWizardDraftWrites, clearAllWizardDrafts } from '../components/onboarding/wizardDraft'
import { markSessionExpired } from './sessionExpired'

type Session = Schemas['AuthSessionResponse']

interface AuthValue {
  session: Session | null
  isLoading: boolean
  login: (body: Schemas['LoginRequest']) => Promise<void>
  register: (body: Schemas['RegisterRequest']) => Promise<void>
  logout: () => Promise<void>
  refreshSession: () => Promise<void>
}

const SESSION_KEY = ['session']
const AuthContext = createContext<AuthValue | null>(null)

function endSession(queryClient: QueryClient) {
  queryClient.setQueryData(SESSION_KEY, null)
  // Drop every other cached query so the next user never sees this household's data.
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== SESSION_KEY[0] })
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const { data, isLoading } = useQuery({
    queryKey: SESSION_KEY,
    queryFn: async () => (await api.GET('/api/v1/auth/me')).data ?? null,
    retry: false,
    staleTime: Infinity,
  })

  useEffect(() => {
    setUnauthorizedHandler(() => {
      // Parallel requests can all report the same expiry; only the first one ends the session.
      if (!queryClient.getQueryData(SESSION_KEY)) return
      // Onboarding drafts stay, so signing back in resumes the wizard.
      markSessionExpired()
      endSession(queryClient)
    })
    return () => setUnauthorizedHandler(null)
  }, [queryClient])

  const start = (result: { data?: Session; error?: unknown }) => {
    if (!result.data) throw new Error(errorMessage(result.error))
    queryClient.setQueryData(SESSION_KEY, result.data)
    allowWizardDraftWrites()
  }

  const value: AuthValue = {
    session: data ?? null,
    isLoading,
    login: async (body) => start(await api.POST('/api/v1/auth/login', { body })),
    register: async (body) => start(await api.POST('/api/v1/auth/register', { body })),
    refreshSession: async () => {
      const { data: fresh } = await api.GET('/api/v1/auth/me')
      // A refresh started before sign-out must never resurrect the old session.
      if (queryClient.getQueryData(SESSION_KEY) === null) return
      queryClient.setQueryData(SESSION_KEY, fresh ?? null)
    },
    logout: async () => {
      await api.POST('/api/v1/auth/logout')
      blockWizardDraftWrites()
      clearAllWizardDrafts()
      endSession(queryClient)
    },
  }
  return <AuthContext value={value}>{children}</AuthContext>
}

export function useOptionalAuth() {
  return useContext(AuthContext)
}

export function useAuth() {
  const context = useOptionalAuth()
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
