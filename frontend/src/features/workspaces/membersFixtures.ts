import type { WorkspaceMember, WorkspaceMembers } from './membersApi'

export const memberFixtures = [
  {
    user_id: 'alice',
    display_name: 'Alice',
    role: 'owner',
    joined_at: '2026-10-01T00:00:00Z',
  },
  {
    user_id: 'bob',
    display_name: 'Bob',
    role: 'admin',
    joined_at: '2026-10-02T00:00:00Z',
  },
  {
    user_id: 'carol',
    display_name: 'Carol',
    role: 'member',
    joined_at: '2026-10-03T00:00:00Z',
  },
] as const satisfies readonly WorkspaceMember[]

export const memberPageFixture = {
  workspace: { id: 'team', name: 'Design team' },
  current_user_id: 'alice',
  members: [...memberFixtures],
} satisfies WorkspaceMembers
