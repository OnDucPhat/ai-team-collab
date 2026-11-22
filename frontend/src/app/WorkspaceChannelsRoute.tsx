import { useCallback, useMemo, useState, type ComponentProps } from 'react'
import { useParams, useSearchParams } from 'react-router'
import { NotificationsButton } from '@/features/notifications/NotificationsButton'
import { ChannelsPage } from '@/features/channels/ChannelsPage'
import { ChannelRequestError } from '@/features/channels/channelsApi'
import { ChannelTaskBoard } from './ChannelTaskBoard'
import { ChannelConversation } from './ChannelConversation'
import { ChannelTasksContext } from './channelTasksContext'
import { WorkspaceSwitcher } from '@/features/workspaces/WorkspaceSwitcher'
import {
  listMembers,
  MemberRequestError,
} from '@/features/workspaces/membersApi'
import {
  listWorkspaces,
  WorkspaceRequestError,
} from '@/features/workspaces/workspacesApi'

async function loadMemberCandidates(workspaceId: string, signal: AbortSignal) {
  try {
    return (await listMembers(workspaceId, signal)).members
  } catch (error) {
    if (error instanceof MemberRequestError)
      throw new ChannelRequestError(error.status)
    throw error
  }
}

function ChannelWorkspaceSwitcher({
  workspace,
  onUnauthorized,
}: {
  workspace: { id: string; name: string }
  onUnauthorized: () => void
}) {
  return (
    <WorkspaceSwitcher
      currentWorkspace={workspace}
      onUnauthorized={onUnauthorized}
    />
  )
}

function MentionConversation(
  props: ComponentProps<typeof ChannelConversation>,
) {
  const [params, setParams] = useSearchParams()
  const targetId = params.get('message') ?? undefined
  const targetParentId = params.get('thread') ?? undefined
  return (
    <ChannelConversation
      {...props}
      targetId={targetId}
      targetParentId={targetParentId}
      onClearTarget={() => {
        setParams(
          (current) => {
            const next = new URLSearchParams(current)
            next.delete('message')
            next.delete('thread')
            return next
          },
          { replace: true },
        )
      }}
    />
  )
}

type WorkspaceChannelsRouteProps = {
  collapsedByWorkspace: ReadonlyMap<string, ReadonlySet<string | null>>
  onToggleCategory: (workspaceId: string, category: string | null) => void
}

export function WorkspaceChannelsRoute({
  collapsedByWorkspace,
  onToggleCategory,
}: WorkspaceChannelsRouteProps) {
  const { workspaceId = '', channelId } = useParams()
  const [revision, setRevision] = useState(0)
  const tasks = useMemo(
    () => ({ revision, created: () => setRevision((value) => value + 1) }),
    [revision],
  )
  const loadWorkspace = useCallback(
    async (signal: AbortSignal) => {
      try {
        const workspaces = await listWorkspaces(signal)
        const workspace = workspaces.find((item) => item.id === workspaceId)
        if (!workspace) throw new ChannelRequestError(404)
        return {
          id: workspace.id,
          name: workspace.name,
          canCreatePrivate:
            workspace.role === 'admin' || workspace.role === 'owner',
          canCreateAnnouncement:
            workspace.role === 'admin' || workspace.role === 'owner',
        }
      } catch (error) {
        if (error instanceof WorkspaceRequestError)
          throw new ChannelRequestError(error.status)
        throw error
      }
    },
    [workspaceId],
  )
  return (
    <ChannelTasksContext.Provider value={tasks}>
      <ChannelsPage
        key={workspaceId}
        workspaceId={workspaceId}
        channelId={channelId}
        collapsed={collapsedByWorkspace.get(workspaceId) ?? new Set()}
        onToggleCategory={(category) => onToggleCategory(workspaceId, category)}
        loadWorkspace={loadWorkspace}
        loadMemberCandidates={loadMemberCandidates}
        Switcher={ChannelWorkspaceSwitcher}
        Conversation={MentionConversation}
        Notifications={NotificationsButton}
        Tasks={ChannelTaskBoard}
      />
    </ChannelTasksContext.Provider>
  )
}
