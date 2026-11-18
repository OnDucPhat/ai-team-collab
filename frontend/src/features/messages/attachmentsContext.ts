import { createContext } from 'react'
export const AttachmentsContext = createContext<{
  workspaceId: string
  channelId: string
} | null>(null)
