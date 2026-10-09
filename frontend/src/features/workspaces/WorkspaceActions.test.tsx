import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkspaceActions } from './WorkspaceActions'
import type { Workspace } from './workspacesApi'

const workspace: Workspace = {
  id: 'team-id',
  name: 'Design team',
  role: 'owner',
  created_by: 'alice',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
}
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })
function setup(role: Workspace['role'] = 'owner') {
  const onUpdated = vi.fn(),
    onDeleted = vi.fn(),
    onUnauthorized = vi.fn()
  render(
    <WorkspaceActions
      workspace={{ ...workspace, role }}
      onUpdated={onUpdated}
      onDeleted={onDeleted}
      onUnauthorized={onUnauthorized}
    />,
  )
  return { user: userEvent.setup(), onUpdated, onDeleted, onUnauthorized }
}
afterEach(() => vi.unstubAllGlobals())

describe('WorkspaceActions', () => {
  it('offers no management controls to members', () => {
    setup('member')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
  it('lets admins edit but not delete', () => {
    setup('admin')
    expect(screen.getByRole('button', { name: 'Edit workspace' })).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Delete workspace' }),
    ).not.toBeInTheDocument()
  })
  it('renames with the server response and restores focus', async () => {
    const updated = { ...workspace, name: 'New name' }
    const fetch = vi.fn().mockResolvedValue(reply(updated))
    vi.stubGlobal('fetch', fetch)
    const { user, onUpdated } = setup()
    await user.click(screen.getByRole('button', { name: 'Edit workspace' }))
    expect(screen.getByLabelText('New workspace name')).toHaveFocus()
    await user.clear(screen.getByLabelText('New workspace name'))
    await user.type(screen.getByLabelText('New workspace name'), '  New name  ')
    await user.click(screen.getByRole('button', { name: 'Save name' }))
    expect(onUpdated).toHaveBeenCalledWith(updated)
    expect(fetch).toHaveBeenCalledWith(
      '/workspaces/team-id',
      expect.objectContaining({
        method: 'PATCH',
        credentials: 'same-origin',
        body: JSON.stringify({ name: 'New name' }),
      }),
    )
    expect(screen.getByRole('button', { name: 'Edit workspace' })).toHaveFocus()
  })
  it.each(['', 'x'.repeat(101), '😀'.repeat(101)])(
    'rejects an invalid name without sending it',
    async (name) => {
      const fetch = vi.fn()
      vi.stubGlobal('fetch', fetch)
      const { user } = setup()
      await user.click(screen.getByRole('button', { name: 'Edit workspace' }))
      await user.clear(screen.getByLabelText('New workspace name'))
      if (name) await user.paste(name)
      await user.click(screen.getByRole('button', { name: 'Save name' }))
      expect(screen.getByRole('alert')).toHaveTextContent('1 to 100')
      expect(fetch).not.toHaveBeenCalled()
    },
  )
  it('cancels editing without a request', async () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const { user } = setup()
    await user.click(screen.getByRole('button', { name: 'Edit workspace' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Edit workspace' })).toHaveFocus()
    expect(fetch).not.toHaveBeenCalled()
  })
  it('requires confirmation and allows cancellation before deleting', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    const { user, onDeleted } = setup()
    await user.click(screen.getByRole('button', { name: 'Delete workspace' }))
    expect(screen.getByText(/cannot be undone/i)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    expect(fetch).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(fetch).not.toHaveBeenCalled()
    expect(
      screen.getByRole('button', { name: 'Delete workspace' }),
    ).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Delete workspace' }))
    await user.click(screen.getByRole('button', { name: 'Confirm deletion' }))
    expect(fetch).toHaveBeenCalledWith(
      '/workspaces/team-id',
      expect.objectContaining({ method: 'DELETE', credentials: 'same-origin' }),
    )
    expect(onDeleted).toHaveBeenCalledWith(workspace.id)
  })
  it.each([403, 404, 422, 500])(
    'keeps edit input and explains a %s response',
    async (status) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply({}, status)))
      const { user, onUpdated } = setup()
      await user.click(screen.getByRole('button', { name: 'Edit workspace' }))
      await user.click(screen.getByRole('button', { name: 'Save name' }))
      expect(await screen.findByRole('alert')).toHaveTextContent(
        status === 403
          ? /permission|origin/i
          : status === 404
            ? /no longer available/i
            : status === 422
              ? /1 to 100/i
              : /couldn't confirm/i,
      )
      expect(screen.getByLabelText('New workspace name')).toHaveValue(
        'Design team',
      )
      expect(onUpdated).not.toHaveBeenCalled()
    },
  )
  it('rejects malformed successful rename responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply({ name: 'New' })))
    const { user, onUpdated } = setup()
    await user.click(screen.getByRole('button', { name: 'Edit workspace' }))
    await user.click(screen.getByRole('button', { name: 'Save name' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /couldn't confirm/i,
    )
    expect(onUpdated).not.toHaveBeenCalled()
  })
  it('clears the session UI when a mutation returns 401', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply({}, 401)))
    const { user, onUnauthorized } = setup()
    await user.click(screen.getByRole('button', { name: 'Delete workspace' }))
    await user.click(screen.getByRole('button', { name: 'Confirm deletion' }))
    expect(onUnauthorized).toHaveBeenCalledOnce()
  })
  it('prevents duplicate deletions and retains the card on a network error', async () => {
    let reject!: (reason: Error) => void
    const fetch = vi.fn().mockImplementation(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail
        }),
    )
    vi.stubGlobal('fetch', fetch)
    const { user, onDeleted } = setup()
    await user.click(screen.getByRole('button', { name: 'Delete workspace' }))
    await user.click(screen.getByRole('button', { name: 'Confirm deletion' }))
    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    reject(new Error('Offline'))
    await waitFor(() => expect(screen.getByRole('alert')).toBeVisible())
    expect(onDeleted).not.toHaveBeenCalled()
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
