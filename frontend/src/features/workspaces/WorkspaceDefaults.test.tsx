import { MemoryRouter } from 'react-router'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkspacesPage } from './WorkspacesPage'
const workspace = {
  id: 'team',
  name: 'Design team',
  role: 'owner',
  created_by: 'user',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
}
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })
afterEach(() => vi.unstubAllGlobals())
it('shows the persisted default and changes it only after a successful save', async () => {
  let defaultId: string | null = 'team'
  let reject = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/workspaces') return reply([workspace])
      if (init?.method === 'PUT') {
        if (reject) return reply({}, 500)
        defaultId = JSON.parse(String(init.body)).workspace_id
      }
      return reply({ workspace_id: defaultId })
    }),
  )
  const user = userEvent.setup()
  render(<WorkspacesPage />, { wrapper: MemoryRouter })
  await screen.findByRole('heading', { name: 'Design team' })
  expect(await screen.findByText('Default workspace')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Manage Design team' }))
  await user.click(
    screen.getByRole('button', { name: 'Clear default for Design team' }),
  )
  expect(screen.queryByText('Default workspace')).not.toBeInTheDocument()
  reject = true
  await user.click(
    screen.getByRole('button', { name: 'Set default for Design team' }),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent("couldn't confirm")
  expect(screen.queryByText('Default workspace')).not.toBeInTheDocument()
  reject = false
  await user.click(
    screen.getByRole('button', { name: 'Reload default workspace' }),
  )
  await user.click(screen.getByRole('button', { name: 'Manage Design team' }))
  await user.click(
    await screen.findByRole('button', { name: 'Set default for Design team' }),
  )
  expect(await screen.findByText('Default workspace')).toBeVisible()
})
it('removes the directory when the preference request reports an expired session', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) =>
      path === '/workspaces' ? reply([workspace]) : reply({}, 401),
    ),
  )
  render(<WorkspacesPage />, { wrapper: MemoryRouter })
  expect(
    await screen.findByText('Sign in to view your workspaces.'),
  ).toBeVisible()
  expect(screen.queryByRole('table')).not.toBeInTheDocument()
})

it('reloads the default controls when the user restores a session and retries', async () => {
  let signedIn = false
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      if (!signedIn) return reply({}, 401)
      return path === '/workspaces'
        ? reply([workspace])
        : reply({ workspace_id: null })
    }),
  )
  const user = userEvent.setup()
  render(<WorkspacesPage />, { wrapper: MemoryRouter })
  await screen.findByText('Sign in to view your workspaces.')
  signedIn = true
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  await user.click(
    await screen.findByRole('button', { name: 'Manage Design team' }),
  )
  expect(
    screen.getByRole('button', { name: 'Set default for Design team' }),
  ).toBeEnabled()
})

it('explains the sign-in destination and offers an explicit link without navigating on selection', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) =>
      path === '/workspaces'
        ? reply([workspace])
        : reply({ workspace_id: 'team' }),
    ),
  )
  render(<WorkspacesPage />, { wrapper: MemoryRouter })
  const summary = await screen.findByRole('region', {
    name: 'Default workspace preference',
  })
  expect(summary).toHaveTextContent('Start after sign-in')
  expect(summary).toHaveTextContent(
    "You'll open this workspace automatically after you sign in.",
  )
  expect(
    screen.getByRole('link', { name: 'Open default workspace' }),
  ).toHaveAttribute('href', '/app/workspaces/team/channels')
})

it('distinguishes loading from no preference and explains the fallback after clearing', async () => {
  let finish!: (value: Response) => void
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string) =>
      path === '/workspaces'
        ? Promise.resolve(reply([workspace]))
        : new Promise<Response>((resolve) => {
            finish = resolve
          }),
    ),
  )
  render(<WorkspacesPage />, { wrapper: MemoryRouter })
  await screen.findByRole('heading', { name: 'Design team' })
  expect(screen.getByText('Loading your sign-in preference…')).toBeVisible()
  expect(screen.queryByText('No default selected')).not.toBeInTheDocument()
  finish(reply({ workspace_id: null }))
  expect(await screen.findByText('No default selected')).toBeVisible()
  expect(
    screen.getByText("After you sign in, you'll see all your workspaces."),
  ).toBeVisible()
  expect(
    screen.queryByRole('link', { name: 'Open default workspace' }),
  ).not.toBeInTheDocument()
})

it('announces set and clear only after the server confirms, and names the saved choice', async () => {
  let finish!: (value: Response) => void
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init?: RequestInit) => {
      if (path === '/workspaces') return Promise.resolve(reply([workspace]))
      if (init?.method === 'PUT')
        return new Promise<Response>((resolve) => {
          finish = resolve
        })
      return Promise.resolve(reply({ workspace_id: null }))
    }),
  )
  const user = userEvent.setup()
  render(<WorkspacesPage />, { wrapper: MemoryRouter })
  await user.click(
    await screen.findByRole('button', { name: 'Manage Design team' }),
  )
  await user.click(
    screen.getByRole('button', { name: 'Set default for Design team' }),
  )
  expect(screen.getByText('Saving your sign-in preference…')).toBeVisible()
  expect(
    screen.queryByText(/Design team is now your default/),
  ).not.toBeInTheDocument()
  finish(reply({ workspace_id: 'team' }))
  expect(
    await screen.findByText(
      'Design team is now your default. It will open automatically after you sign in.',
    ),
  ).toBeVisible()
  await user.click(
    screen.getByRole('button', { name: 'Clear default workspace' }),
  )
  expect(
    screen.queryByText(
      'Default cleared. After you sign in, you’ll see all your workspaces.',
    ),
  ).not.toBeInTheDocument()
  finish(reply({ workspace_id: null }))
  expect(
    await screen.findByText(
      'Default cleared. After you sign in, you’ll see all your workspaces.',
    ),
  ).toBeVisible()
  expect(screen.getByText('No default selected')).toBeVisible()
})

it('does not show a saved destination or a success message after an ambiguous save', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/workspaces') return reply([workspace])
      return init?.method === 'PUT'
        ? reply({}, 500)
        : reply({ workspace_id: null })
    }),
  )
  const user = userEvent.setup()
  render(<WorkspacesPage />, { wrapper: MemoryRouter })
  await user.click(
    await screen.findByRole('button', { name: 'Manage Design team' }),
  )
  await user.click(
    screen.getByRole('button', { name: 'Set default for Design team' }),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent("couldn't confirm")
  expect(screen.queryByText(/is now your default/)).not.toBeInTheDocument()
  expect(
    screen.queryByRole('link', { name: 'Open default workspace' }),
  ).not.toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Reload default workspace' }),
  ).toBeEnabled()
})

it('requires the saved response to confirm the requested choice before announcing success', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/workspaces') return reply([workspace])
      return reply({
        workspace_id: init?.method === 'PUT' ? 'different-team' : null,
      })
    }),
  )
  const user = userEvent.setup()
  render(<WorkspacesPage />, { wrapper: MemoryRouter })
  await user.click(
    await screen.findByRole('button', { name: 'Manage Design team' }),
  )
  await user.click(
    screen.getByRole('button', { name: 'Set default for Design team' }),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent("couldn't confirm")
  expect(
    screen.queryByText(/Design team is now your default/),
  ).not.toBeInTheDocument()
})

it('stops labeling the previous choice as confirmed after a save with an unknown outcome', async () => {
  const other = { ...workspace, id: 'other', name: 'Other team' }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path === '/workspaces') return reply([workspace, other])
      return init?.method === 'PUT'
        ? reply({}, 500)
        : reply({ workspace_id: 'team' })
    }),
  )
  const user = userEvent.setup()
  render(<WorkspacesPage />, { wrapper: MemoryRouter })
  expect(await screen.findByText('Default workspace')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Manage Other team' }))
  await user.click(
    screen.getByRole('button', { name: 'Set default for Other team' }),
  )
  await screen.findByRole('alert')
  expect(
    screen.queryByText('Default workspace', { exact: true }),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('link', { name: 'Open default workspace' }),
  ).not.toBeInTheDocument()
})

it('restores controls when refreshing cancels a pending save and ignores its late response', async () => {
  let finish!: (value: Response) => void
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string, init?: RequestInit) => {
      if (path === '/workspaces') return Promise.resolve(reply([workspace]))
      if (init?.method === 'PUT')
        return new Promise<Response>((resolve) => {
          finish = resolve
        })
      return Promise.resolve(reply({ workspace_id: null }))
    }),
  )
  const user = userEvent.setup()
  render(<WorkspacesPage />, { wrapper: MemoryRouter })
  await user.click(
    await screen.findByRole('button', { name: 'Manage Design team' }),
  )
  await user.click(
    screen.getByRole('button', { name: 'Set default for Design team' }),
  )
  expect(screen.getByText('Saving your sign-in preference…')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Refresh list' }))
  await waitFor(() =>
    expect(
      screen.queryByText('Saving your sign-in preference…'),
    ).not.toBeInTheDocument(),
  )
  await user.click(screen.getByRole('button', { name: 'Manage Design team' }))
  expect(
    screen.getByRole('button', { name: 'Set default for Design team' }),
  ).toBeEnabled()
  await act(async () => {
    finish(reply({ workspace_id: 'team' }))
  })
  expect(
    screen.queryByText('Default workspace', { exact: true }),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByText(/Design team is now your default/),
  ).not.toBeInTheDocument()
})
