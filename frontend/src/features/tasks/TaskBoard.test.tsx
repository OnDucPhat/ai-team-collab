import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { TaskBoard } from './TaskBoard'
import { createTask, deleteTask, listTasks, updateTask } from './tasksApi'

vi.mock('./tasksApi', () => ({
  listTasks: vi.fn(),
  createTask: vi.fn(),
  updateTask: vi.fn(),
  deleteTask: vi.fn(),
}))

const task = {
  id: 'task-1',
  workspace_id: 'workspace-1',
  channel_id: 'channel-1',
  title: 'Draft proposal',
  description: 'First pass',
  status: 'todo' as const,
  assignee_id: null,
  assignee_name: null,
  created_by: 'user-1',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

beforeEach(() => {
  vi.mocked(listTasks).mockResolvedValue([task])
  vi.mocked(createTask).mockResolvedValue({
    ...task,
    id: 'task-2',
    title: 'New task',
  })
  vi.mocked(updateTask).mockImplementation(
    async (_workspace, _channel, _id, input) => ({ ...task, ...input }),
  )
  vi.mocked(deleteTask).mockResolvedValue(undefined)
})

test('creates, edits, moves with the status control, and deletes channel tasks', async () => {
  const user = userEvent.setup()
  render(<TaskBoard workspaceId="workspace-1" channelId="channel-1" />)

  expect(await screen.findByText('Draft proposal')).toBeInTheDocument()
  const inProgress = screen.getByRole('heading', {
    name: /In progress/,
  }).parentElement
  fireEvent.drop(inProgress as HTMLElement, {
    dataTransfer: { getData: () => 'task-1' },
  })
  await waitFor(() =>
    expect(updateTask).toHaveBeenCalledWith(
      'workspace-1',
      'channel-1',
      'task-1',
      expect.objectContaining({ status: 'in_progress' }),
    ),
  )
  await user.type(screen.getByLabelText('Task title'), 'New task')
  await user.click(screen.getByRole('button', { name: 'Add task' }))
  await waitFor(() => expect(createTask).toHaveBeenCalled())

  const originalTask = screen.getByText('Draft proposal').closest('article')
  await user.click(
    within(originalTask as HTMLElement).getByRole('button', { name: 'Edit' }),
  )
  await user.clear(screen.getByLabelText('Edit Draft proposal'))
  await user.type(
    screen.getByLabelText('Edit Draft proposal'),
    'Revised proposal',
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(updateTask).toHaveBeenCalled())

  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Move Revised proposal' }),
    'done',
  )
  await waitFor(() =>
    expect(updateTask).toHaveBeenLastCalledWith(
      'workspace-1',
      'channel-1',
      'task-1',
      expect.objectContaining({ status: 'done' }),
    ),
  )
  fireEvent.click(screen.getAllByRole('button', { name: 'Delete' })[0])
  await waitFor(() =>
    expect(deleteTask).toHaveBeenCalledWith(
      'workspace-1',
      'channel-1',
      'task-2',
    ),
  )
})
