import { useContext } from 'react'
import { TaskBoard } from '@/features/tasks/TaskBoard'
import { ChannelTasksContext } from './channelTasksContext'

type ChannelTaskBoardProps = { workspaceId: string; channelId: string }

export function ChannelTaskBoard(props: ChannelTaskBoardProps) {
  const { revision } = useContext(ChannelTasksContext)
  return <TaskBoard {...props} revision={revision} />
}
