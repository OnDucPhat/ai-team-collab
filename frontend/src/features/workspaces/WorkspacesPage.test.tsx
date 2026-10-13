import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { WorkspacesPage } from './WorkspacesPage'

const workspace = {
  id: 'workspace-1',
  name: 'Design team',
  role: 'owner',
  created_by: 'user-1',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
}
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })
afterEach(() => vi.unstubAllGlobals())

describe('WorkspacesPage', () => {
  it('updates a renamed workspace and removes it after confirmed deletion', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(reply([workspace]))
        .mockResolvedValueOnce(reply({ ...workspace, name: 'Updated team' }))
        .mockResolvedValueOnce(new Response(null, { status: 204 })),
    )
    const user = userEvent.setup()
    render(<WorkspacesPage />)
    await screen.findByRole('heading', { name: 'Design team' })
    await user.click(screen.getByRole('button', { name: 'Edit workspace' }))
    await user.clear(screen.getByLabelText('New workspace name'))
    await user.type(screen.getByLabelText('New workspace name'), 'Updated team')
    await user.click(screen.getByRole('button', { name: 'Save name' }))
    expect(
      await screen.findByRole('heading', { name: 'Updated team' }),
    ).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Delete workspace' }))
    await user.click(screen.getByRole('button', { name: 'Confirm deletion' }))
    expect(await screen.findByText('No workspaces yet.')).toBeVisible()
    expect(screen.getByRole('status')).toHaveTextContent(
      'Updated team deleted.',
    )
    expect(screen.getByRole('heading', { name: 'Your teams' })).toHaveFocus()
  })

  it('removes private workspace data when editing returns 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(reply([workspace]))
        .mockResolvedValueOnce(reply({}, 401)),
    )
    const user = userEvent.setup()
    render(<WorkspacesPage />)
    await screen.findByRole('heading', { name: 'Design team' })
    await user.click(screen.getByRole('button', { name: 'Edit workspace' }))
    await user.click(screen.getByRole('button', { name: 'Save name' }))
    expect(
      await screen.findByText('Sign in to view your workspaces.'),
    ).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: 'Design team' }),
    ).not.toBeInTheDocument()
  })

  it('preserves the name and shows validation feedback after a server 422', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(
        reply(
          { detail: [{ loc: ['body', 'name'], msg: 'Invalid name' }] },
          422,
        ),
      )
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    render(<WorkspacesPage />)
    await screen.findByText('No workspaces yet.')
    await user.type(screen.getByLabelText('Workspace name'), 'Design team')
    await user.click(screen.getByRole('button', { name: 'Create workspace' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '1 to 100 characters',
    )
    expect(screen.getByLabelText('Workspace name')).toHaveValue('Design team')
    expect(
      screen.getByRole('button', { name: 'Create workspace' }),
    ).toBeEnabled()
    expect(
      screen.queryByRole('heading', { name: 'Design team' }),
    ).not.toBeInTheDocument()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each([{}, [{ id: 'incomplete' }]])(
    'shows a retry when the list response is invalid: %j',
    async (body) => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(body)))
      render(<WorkspacesPage />)
      expect(await screen.findByRole('alert')).toHaveTextContent(
        "We couldn't load your workspaces",
      )
      expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
    },
  )

  it('does not confirm creation when the success response is invalid', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(reply([]))
        .mockResolvedValueOnce(
          reply({ id: 'incomplete', name: 'Design team' }, 201),
        ),
    )
    const user = userEvent.setup()
    render(<WorkspacesPage />)
    await screen.findByText('No workspaces yet.')
    await user.type(screen.getByLabelText('Workspace name'), 'Design team')
    await user.click(screen.getByRole('button', { name: 'Create workspace' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "We couldn't confirm your workspace was created",
    )
    expect(screen.getByLabelText('Workspace name')).toHaveValue('Design team')
    expect(
      screen.queryByRole('heading', { name: 'Design team' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Create workspace' }),
    ).toBeEnabled()
  })

  it('clears the list and form if the session expires during creation', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(reply([workspace]))
        .mockResolvedValueOnce(reply({}, 401)),
    )
    const user = userEvent.setup()
    render(<WorkspacesPage />)
    await screen.findByRole('heading', { name: 'Design team' })
    await user.type(screen.getByLabelText('Workspace name'), 'Another team')
    await user.click(screen.getByRole('button', { name: 'Create workspace' }))
    expect(
      await screen.findByText('Sign in to view your workspaces.'),
    ).toBeVisible()
    expect(
      screen.queryByRole('heading', { name: 'Design team' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Workspace name')).not.toBeInTheDocument()
  })

  it('rejects an overlong Unicode name without a request', async () => {
    const fetch = vi.fn().mockResolvedValue(reply([]))
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    render(<WorkspacesPage />)
    await screen.findByText('No workspaces yet.')
    await user.click(screen.getByLabelText('Workspace name'))
    await user.paste('😀'.repeat(101))
    await user.click(screen.getByRole('button', { name: 'Create workspace' }))
    expect(screen.getByRole('alert')).toHaveTextContent('1 to 100 characters')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('loads the signed-in user’s workspaces and roles', async () => {
    const fetch = vi.fn().mockResolvedValue(reply([workspace]))
    vi.stubGlobal('fetch', fetch)
    render(<WorkspacesPage />)
    expect(screen.getByRole('status')).toHaveTextContent('Loading')
    expect(
      await screen.findByRole('heading', { name: 'Design team' }),
    ).toBeVisible()
    expect(screen.getByText('Owner')).toBeVisible()
    expect(fetch).toHaveBeenCalledWith(
      '/workspaces',
      expect.objectContaining({ credentials: 'same-origin' }),
    )
  })

  it('creates a workspace from the empty state and adds the server response', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply(workspace, 201))
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    render(<WorkspacesPage />)
    expect(await screen.findByText('No workspaces yet.')).toBeVisible()
    await user.type(screen.getByLabelText('Workspace name'), '  Design team  ')
    await user.click(screen.getByRole('button', { name: 'Create workspace' }))
    expect(
      await screen.findByRole('heading', { name: 'Design team' }),
    ).toBeVisible()
    expect(fetch).toHaveBeenLastCalledWith(
      '/workspaces',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ name: 'Design team' }),
      }),
    )
    expect(screen.getByLabelText('Workspace name')).toHaveValue('')
  })

  it('rejects a blank name without submitting', async () => {
    const fetch = vi.fn().mockResolvedValue(reply([]))
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    render(<WorkspacesPage />)
    await screen.findByText('No workspaces yet.')
    await user.type(screen.getByLabelText('Workspace name'), '   ')
    await user.click(screen.getByRole('button', { name: 'Create workspace' }))
    expect(screen.getByRole('alert')).toHaveTextContent('1 to 100 characters')
    expect(screen.getByLabelText('Workspace name')).toHaveFocus()
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('shows a sign-in requirement without a creation form on 401', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply({}, 401)))
    render(<WorkspacesPage />)
    expect(
      await screen.findByText('Sign in to view your workspaces.'),
    ).toBeVisible()
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login',
    )
    expect(screen.queryByLabelText('Workspace name')).not.toBeInTheDocument()
  })

  it('retries a failed list request', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce(reply([]))
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    render(<WorkspacesPage />)
    await screen.findByRole('alert')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No workspaces yet.')).toBeVisible()
  })

  it('preserves the name after a failed create and prevents duplicate submits', async () => {
    let resolve!: (value: Response) => void
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(reply([]))
      .mockImplementationOnce(
        () =>
          new Promise<Response>((done) => {
            resolve = done
          }),
      )
    vi.stubGlobal('fetch', fetch)
    const user = userEvent.setup()
    render(<WorkspacesPage />)
    await screen.findByText('No workspaces yet.')
    await user.type(screen.getByLabelText('Workspace name'), 'Design team')
    await user.click(screen.getByRole('button', { name: 'Create workspace' }))
    expect(screen.getByRole('button', { name: 'Creating…' })).toBeDisabled()
    resolve(reply({}, 500))
    await waitFor(() => expect(screen.getByRole('alert')).toBeVisible())
    expect(screen.getByLabelText('Workspace name')).toHaveValue('Design team')
    expect(fetch).toHaveBeenCalledTimes(2)
  })
})

vi.mock('@/features/workspaces/workspacePreferences', () => ({
  getDefaultWorkspace: async () => null,
  setDefaultWorkspace: async (id: string | null) => id,
  workspacePath: (id: string) =>
    `/app/workspaces/${encodeURIComponent(id)}/members`,
}))
