import { render, screen } from '@testing-library/react'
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
  render(<WorkspacesPage />)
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
  render(<WorkspacesPage />)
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
  render(<WorkspacesPage />)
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
