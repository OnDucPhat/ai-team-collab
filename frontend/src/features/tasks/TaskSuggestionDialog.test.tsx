import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { TaskSuggestionDialog } from './TaskSuggestionDialog'
import { suggestTask, SuggestionRequestError } from './suggestionsApi'
import { createTask } from './tasksApi'

vi.mock('./suggestionsApi', async (original) => ({
  ...(await original<object>()),
  suggestTask: vi.fn(),
}))
vi.mock('./tasksApi', async (original) => ({
  ...(await original<object>()),
  createTask: vi.fn(),
}))

beforeEach(() => {
  vi.clearAllMocks()
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  vi.mocked(suggestTask).mockResolvedValue({
    suggestion: { title: 'Viết báo cáo', description: 'Bản nháp' },
  })
  vi.mocked(createTask).mockResolvedValue({ id: 't' } as Awaited<
    ReturnType<typeof createTask>
  >)
})

function setup() {
  const onClose = vi.fn(),
    onCreated = vi.fn(),
    onRevoke = vi.fn()
  const props = {
    workspaceId: 'w',
    channelId: 'c',
    messageId: 'm',
    returnFocus: null,
    onClose,
    onCreated,
    onRevoke,
  }
  return { ...render(<TaskSuggestionDialog {...props} />), ...props }
}

it('generates only a draft, lets the user edit, then creates on confirmation', async () => {
  const user = userEvent.setup()
  const { onCreated } = setup()
  const title = await screen.findByRole('textbox', { name: 'Task title' })
  await waitFor(() => expect(title).toHaveValue('Viết báo cáo'))
  expect(createTask).not.toHaveBeenCalled()
  await user.clear(title)
  await user.type(title, 'Hoàn thành báo cáo')
  await user.click(screen.getByRole('button', { name: 'Create task' }))
  expect(createTask).toHaveBeenCalledWith(
    'w',
    'c',
    {
      title: 'Hoàn thành báo cáo',
      description: 'Bản nháp',
      status: 'todo',
      assignee_id: null,
    },
    expect.any(AbortSignal),
  )
  expect(onCreated).toHaveBeenCalledOnce()
})

it('offers an empty editable form after provider failure', async () => {
  vi.mocked(suggestTask).mockRejectedValue(new Error('unavailable'))
  setup()
  expect(await screen.findByRole('alert')).toHaveTextContent(/enter.*manually/i)
  expect(screen.getByRole('textbox', { name: 'Task title' })).toHaveValue('')
})

it('aborts when closed and ignores a late suggestion', async () => {
  vi.mocked(suggestTask).mockImplementation(() => new Promise(() => {}))
  const { unmount } = setup()
  const signal = vi.mocked(suggestTask).mock.calls[0][3]
  unmount()
  expect(signal.aborted).toBe(true)
  expect(createTask).not.toHaveBeenCalled()
})

it.each([401, 403, 404])('revokes protected drafts on %s', async (status) => {
  vi.mocked(suggestTask).mockRejectedValue(new SuggestionRequestError(status))
  const { onRevoke } = setup()
  await waitFor(() => expect(onRevoke).toHaveBeenCalledOnce())
  expect(createTask).not.toHaveBeenCalled()
})

it('supports manual entry when nothing is actionable', async () => {
  vi.mocked(suggestTask).mockResolvedValue({
    suggestion: null,
    reason: 'no_actionable',
  })
  setup()
  await screen.findByText(/No actionable task/)
  expect(screen.getByRole('textbox', { name: 'Task title' })).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Create task' })).toBeDisabled()
})

it('prevents duplicate submissions and retains the draft after an uncertain write', async () => {
  let reject!: (reason: Error) => void
  vi.mocked(createTask).mockImplementation(
    () =>
      new Promise((_resolve, fail) => {
        reject = fail
      }),
  )
  const { onCreated } = setup()
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Task title' })).toBeEnabled(),
  )
  const button = screen.getByRole('button', { name: 'Create task' })
  fireEvent.click(button)
  fireEvent.click(button)
  expect(createTask).toHaveBeenCalledOnce()
  await act(async () => reject(new Error('connection lost')))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /Check the task board/,
  )
  expect(screen.getByRole('textbox', { name: 'Task title' })).not.toHaveValue(
    '',
  )
  expect(onCreated).not.toHaveBeenCalled()
})

it('ignores completion of the previous message when selection changes', async () => {
  let resolve!: (value: Awaited<ReturnType<typeof suggestTask>>) => void
  vi.mocked(suggestTask).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done
      }),
  )
  const view = setup()
  view.rerender(
    <TaskSuggestionDialog
      workspaceId="w"
      channelId="c"
      messageId="next"
      returnFocus={null}
      onClose={view.onClose}
      onCreated={view.onCreated}
      onRevoke={view.onRevoke}
    />,
  )
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Task title' })).toBeEnabled(),
  )
  await act(async () =>
    resolve({ suggestion: { title: 'Obsolete', description: null } }),
  )
  expect(screen.getByRole('textbox', { name: 'Task title' })).not.toHaveValue(
    'Obsolete',
  )
})
