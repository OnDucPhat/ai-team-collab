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
import { useState } from 'react'

export function App() {
  const [collapsedByWorkspace, setCollapsedByWorkspace] = useState<
    ReadonlyMap<string, ReadonlySet<string | null>>
  >(() => new Map())

  function toggleCategory(workspaceId: string, category: string | null) {
    setCollapsedByWorkspace((previous) => {
      const categories = new Set(previous.get(workspaceId))
      if (categories.has(category)) categories.delete(category)
      else categories.add(category)
      return new Map(previous).set(workspaceId, categories)
    })
  }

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
        element={
          <WorkspaceChannelsRoute
            collapsedByWorkspace={collapsedByWorkspace}
            onToggleCategory={toggleCategory}
          />
        }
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
