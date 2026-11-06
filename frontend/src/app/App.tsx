import { WorkspaceLoginRoute } from './WorkspaceLoginRoute'
import { WorkspaceChannelsRoute } from './WorkspaceChannelsRoute'
import { WorkspaceConversationsRoute } from './WorkspaceConversationsRoute'
import { Route, Routes } from 'react-router'
import { LoginPage } from '@/features/auth/LoginPage'
import { PasswordResetPage } from '@/features/auth/PasswordResetPage'
import { ProfilePage } from '@/features/profile/ProfilePage'
import { LandingPage } from '@/features/landing/LandingPage'
import { WorkspacesPage } from '@/features/workspaces/WorkspacesPage'
import { WorkspaceMembersPage } from '@/features/workspaces/WorkspaceMembersPage'
import { AcceptInvitationPage } from '@/features/workspaces/AcceptInvitationPage'

export function App() {
  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/profile" element={<ProfilePage />} />
      <Route path="/login" element={<WorkspaceLoginRoute />} />
      <Route
        path="/forgot-password"
        element={<PasswordResetPage key="request" mode="request" />}
      />
      <Route
        path="/reset-password"
        element={<PasswordResetPage key="reset" mode="reset" />}
      />
      <Route path="/register" element={<LoginPage initialMode="register" />} />
      <Route path="/app/workspaces" element={<WorkspacesPage />} />
      <Route
        path="/app/workspaces/:workspaceId/channels/:channelId?"
        element={<WorkspaceChannelsRoute />}
      />
      <Route
        path="/app/workspaces/:workspaceId/messages/:conversationId?"
        element={<WorkspaceConversationsRoute />}
      />
      <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
      <Route
        path="/app/workspaces/:workspaceId/members"
        element={<WorkspaceMembersPage />}
      />
    </Routes>
  )
}
