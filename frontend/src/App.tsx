import { Navigate, Route, Routes } from 'react-router'

import { LoginPage } from './auth/LoginPage'
import { ProtectedRoute } from './auth/ProtectedRoute'
import { RegisterPage } from './auth/RegisterPage'
import { AppShell } from './components/AppShell'
import { UnsavedChangesProvider } from './components/UnsavedChangesContext'
import { DashboardPage } from './pages/DashboardPage'
import { DealsPage } from './pages/DealsPage'
import { InsightsPage } from './pages/InsightsPage'
import { MealDetailPage } from './pages/MealDetailPage'
import { MealsPage } from './pages/MealsPage'
import { OnboardingPage } from './pages/OnboardingPage'
import { ShoppingPage } from './pages/ShoppingPage'
import { SettingsPage } from './pages/SettingsPage'
import { StaplesPage } from './pages/StaplesPage'

export function App() {
  return (
    <UnsavedChangesProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route element={<ProtectedRoute />}>
          <Route element={<AppShell />}>
            <Route index element={<DashboardPage />} />
            <Route path="/onboarding" element={<OnboardingPage />} />
            <Route path="/meals" element={<MealsPage />} />
            <Route path="/meals/:mealId" element={<MealDetailPage />} />
            <Route path="/deals" element={<DealsPage />} />
            <Route path="/insights" element={<InsightsPage />} />
            <Route path="/shopping" element={<ShoppingPage />} />
            <Route path="/staples" element={<StaplesPage />} />
            <Route path="/settings" element={<SettingsPage />} />
          </Route>
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </UnsavedChangesProvider>
  )
}
