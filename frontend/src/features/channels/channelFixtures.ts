import type { Channel } from './channelsApi'

export const channelFixtures = [
  {
    id: 'general',
    workspace_id: 'team',
    name: 'General',
    category: null,
    sort: 0,

    topic: null,
    visibility: 'public',
    created_by: 'ada',
    created_at: '2026-10-18T00:00:00Z',
    archived_at: null,
    can_manage: true,
    type: 'text',
    can_post: true,
    is_member: true,
  },
] as const satisfies readonly Channel[]

export const channelWorkspaceFixture = {
  id: 'team',
  name: 'Project team',
  role: 'owner',
  created_by: 'ada',
  created_at: '2026-10-18T00:00:00Z',
  updated_at: '2026-10-18T00:00:00Z',
} as const satisfies {
  id: string
  name: string
  role: string
  created_by: string
  created_at: string
  updated_at: string
}
