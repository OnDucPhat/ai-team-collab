import { MemoryRouter } from 'react-router'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkspacesPage } from './WorkspacesPage'

afterEach(() => vi.unstubAllGlobals())

it('shows metadata, filters Unicode names and sorts the visible directory', async () => {
  const workspace = {
    id: '1',
    name: 'Zebra',
    role: 'owner',
    created_by: 'u',
    created_at: '2026-10-01T00:00:00Z',
    updated_at: '2026-10-02T00:00:00Z',
  }
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          workspace,
          {
            ...workspace,
            id: '2',
            name: 'Đội Alpha',
            role: 'member',
            updated_at: '2026-10-03T00:00:00Z',
          },
        ]),
      ),
    ),
  )
  const user = userEvent.setup()
  render(<WorkspacesPage />, { wrapper: MemoryRouter })
  await screen.findByRole('heading', { name: 'Zebra' })
  const table = screen.getByRole('table', { name: 'Workspace directory' })
  expect(
    within(table).getByRole('columnheader', { name: 'Created' }),
  ).toBeVisible()
  expect(
    within(table).getByRole('columnheader', { name: 'Updated' }),
  ).toBeVisible()
  await user.selectOptions(screen.getByLabelText('Sort workspaces'), 'updated')
  expect(within(table).getAllByRole('row')[1]).toHaveTextContent('Đội Alpha')
  await user.type(screen.getByLabelText('Search workspaces'), 'đội')
  expect(
    screen.queryByRole('heading', { name: 'Zebra' }),
  ).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Đội Alpha' })).toBeVisible()
  await user.clear(screen.getByLabelText('Search workspaces'))
  await user.type(screen.getByLabelText('Search workspaces'), 'no match')
  expect(screen.getByText('No matching workspaces.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(screen.getByRole('heading', { name: 'Zebra' })).toBeVisible()
})

vi.mock('@/features/workspaces/workspacePreferences', () => ({
  getDefaultWorkspace: async () => null,
  setDefaultWorkspace: async (id: string | null) => id,
  workspacePath: (id: string) =>
    `/app/workspaces/${encodeURIComponent(id)}/channels`,
}))
