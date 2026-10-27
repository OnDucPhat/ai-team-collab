export type ChannelAction =
  'topic' | 'members' | 'organize' | 'rename' | 'archive'

export const channelActions = [
  { action: 'topic', label: 'Edit topic', management: true },
  { action: 'members', label: 'Members', management: false },
  { action: 'organize', label: 'Organize channel', management: true },
  { action: 'rename', label: 'Rename channel', management: true },
  { action: 'archive', label: 'Archive channel', management: true },
] as const satisfies readonly {
  action: ChannelAction
  label: string
  management: boolean
}[]
