import { Navigate, Outlet } from 'react-router'

import { useAuth } from './AuthContext'

export function ProtectedRoute() {
  const { session, isLoading } = useAuth()
  if (isLoading) {
    return (
      <p role="status" className="muted p-8 text-center text-sm">
        Loading…
      </p>
    )
  }
  return session ? <Outlet /> : <Navigate to="/login" replace />
}
