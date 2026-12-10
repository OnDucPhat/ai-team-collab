import type { Conversation, ConversationMember } from './conversationsApi'

export const peopleFixtures = [
  { user_id: 'ada', display_name: 'Ada' },
  { user_id: 'bob', display_name: 'Bob' },
  { user_id: 'cy', display_name: 'Cy' },
] as const satisfies readonly ConversationMember[]

export const conversationFixtures = [
  {
    id: 'dm-bob',
    workspace_id: 'team',
    type: 'direct',
    members: [peopleFixtures[0], peopleFixtures[1]],
    created_at: '2026-11-01T00:00:00Z',
    last_message_at: '2026-11-02T00:00:00Z',
  },
  {
    id: 'group-1',
    workspace_id: 'team',
    type: 'group',
    members: [...peopleFixtures],
    created_at: '2026-11-01T00:00:00Z',
    last_message_at: null,
  },
] as const satisfies readonly Conversation[]
