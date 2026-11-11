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
  vi.clearAllMocks()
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

function card(title: string) {
  return screen.getByText(title).closest('article') as HTMLElement
}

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
      { status: 'in_progress' },
    ),
  )
  await user.type(screen.getByLabelText('Task title'), 'New task')
  await user.click(screen.getByRole('button', { name: 'Add task' }))
  await waitFor(() => expect(createTask).toHaveBeenCalled())

  await user.click(
    within(card('Draft proposal')).getByRole('button', { name: 'Edit' }),
  )
  await user.clear(screen.getByLabelText('Edit Draft proposal'))
  await user.type(
    screen.getByLabelText('Edit Draft proposal'),
    'Revised proposal',
  )
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(updateTask).toHaveBeenLastCalledWith(
      'workspace-1',
      'channel-1',
      'task-1',
      { title: 'Revised proposal', description: 'First pass' },
    ),
  )

  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Move Revised proposal' }),
    'done',
  )
  await waitFor(() =>
    expect(updateTask).toHaveBeenLastCalledWith(
      'workspace-1',
      'channel-1',
      'task-1',
      { status: 'done' },
    ),
  )
  await user.click(
    within(card('New task')).getByRole('button', { name: 'Delete' }),
  )
  await user.click(
    within(card('New task')).getByRole('button', { name: 'Confirm delete' }),
  )
  await waitFor(() =>
    expect(deleteTask).toHaveBeenCalledWith(
      'workspace-1',
      'channel-1',
      'task-2',
    ),
  )
  await waitFor(() =>
    expect(screen.queryByText('New task')).not.toBeInTheDocument(),
  )
})

test('asks for confirmation before deleting and keeps the task on cancel', async () => {
  const user = userEvent.setup()
  render(<TaskBoard workspaceId="workspace-1" channelId="channel-1" />)

  await user.click(
    within(await waitFor(() => card('Draft proposal'))).getByRole('button', {
      name: 'Delete',
    }),
  )
  expect(
    within(card('Draft proposal')).getByText('Delete this task?'),
  ).toBeVisible()
  await user.click(
    within(card('Draft proposal')).getByRole('button', { name: 'Keep task' }),
  )
  expect(deleteTask).not.toHaveBeenCalled()
  const trigger = within(card('Draft proposal')).getByRole('button', {
    name: 'Delete',
  })
  expect(trigger).toHaveFocus()
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByText('Delete this task?')).not.toBeInTheDocument()
})

test('shows the server reason when a task change fails', async () => {
  const user = userEvent.setup()
  vi.mocked(updateTask).mockRejectedValue(
    new Error('This task or channel is no longer available.'),
  )
  render(<TaskBoard workspaceId="workspace-1" channelId="channel-1" />)

  await user.selectOptions(
    await screen.findByRole('combobox', { name: 'Move Draft proposal' }),
    'done',
  )
  expect(
    await screen.findByText('This task or channel is no longer available.'),
  ).toBeVisible()
  expect(
    screen.getByRole('combobox', { name: 'Move Draft proposal' }),
  ).toHaveValue('todo')
})
