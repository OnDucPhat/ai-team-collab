import { Route, Routes } from 'react-router'
import { RegistrationPage } from '@/features/auth/RegistrationPage'
import { LandingPage } from '@/features/landing/LandingPage'
import { WorkspacesPage } from '@/features/workspaces/WorkspacesPage'

export function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/register" element={<RegistrationPage />} />
      <Route path="/app/workspaces" element={<WorkspacesPage />} />
    </Routes>
  )
}
