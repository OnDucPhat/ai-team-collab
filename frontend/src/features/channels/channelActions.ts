export type ChannelAction = 'topic' | 'members' | 'rename' | 'archive'

export const channelActions = [
  { action: 'topic', label: 'Edit topic', management: true },
  { action: 'members', label: 'Members', management: false },
  { action: 'rename', label: 'Rename channel', management: true },
  { action: 'archive', label: 'Archive channel', management: true },
] as const satisfies readonly {
  action: ChannelAction
  label: string
  management: boolean
}[]
