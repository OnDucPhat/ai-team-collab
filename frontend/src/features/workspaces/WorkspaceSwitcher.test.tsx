import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
function mount(ui: ReactNode) {
  return render(ui, { wrapper: MemoryRouter })
}
const workspace = {
  id: 'a',
  name: 'Đội Alpha',
  role: 'member',
  created_by: 'u',
  created_at: '2026-10-01',
  updated_at: '2026-10-02',
}
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })
afterEach(() => vi.unstubAllGlobals())
it('returns focus when closing on a non-focusable outside area', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) =>
      path === '/workspaces' ? reply([]) : reply({ workspace_id: null }),
    ),
  )
  const user = userEvent.setup()
  mount(
    <>
      <WorkspaceSwitcher />
      <h1>Outside heading</h1>
    </>,
  )
  const trigger = screen.getByRole('button', { name: 'Switch workspace' })
  await user.click(trigger)
  await user.click(screen.getByRole('heading', { name: 'Outside heading' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
})
it('loads current and default workspaces, searches and restores focus on Escape', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) =>
      path === '/workspaces'
        ? reply([workspace, { ...workspace, id: 'b', name: 'Beta' }])
        : reply({ workspace_id: 'b' }),
    ),
  )
  const user = userEvent.setup()
  mount(<WorkspaceSwitcher currentWorkspace={{ id: 'a', name: 'Đội Alpha' }} />)
  const trigger = screen.getByRole('button', {
    name: 'Switch workspace: Đội Alpha',
  })
  await user.click(trigger)
  const dialog = screen.getByRole('dialog', { name: 'Switch workspace' })
  const search = within(dialog).getByLabelText('Find a workspace')
  expect(search).toHaveFocus()
  const current = await within(dialog).findByRole('link', { name: /Đội Alpha/ })
  expect(current).toHaveAttribute('aria-current', 'page')
  const other = within(dialog).getByRole('link', { name: /Beta/ })
  expect(other).toHaveTextContent('Default')
  expect(other).toHaveAttribute('href', '/app/workspaces/b/channels')
  await user.type(search, 'beta')
  expect(
    within(dialog).queryByRole('link', { name: /Đội Alpha/ }),
  ).not.toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
})
it('reloads on reopen, closes outside and retries network errors', async () => {
  let fail = true
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      if (fail) throw new Error('offline')
      return path === '/workspaces' ? reply([]) : reply({ workspace_id: null })
    }),
  )
  const user = userEvent.setup()
  mount(
    <>
      <WorkspaceSwitcher />
      <button type="button">Outside</button>
    </>,
  )
  await user.click(screen.getByRole('button', { name: 'Switch workspace' }))
  expect(await screen.findByRole('alert')).toHaveTextContent("couldn't load")
  fail = false
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('No workspaces yet.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Outside' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  fail = true
  await user.click(screen.getByRole('button', { name: 'Switch workspace' }))
  expect(await screen.findByRole('alert')).toBeVisible()
})
it('clears private names when the session is rejected', async () => {
  const onUnauthorized = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) =>
      path === '/workspaces' ? reply([workspace]) : reply({}, 401),
    ),
  )
  const user = userEvent.setup()
  mount(<WorkspaceSwitcher onUnauthorized={onUnauthorized} />)
  await user.click(screen.getByRole('button', { name: 'Switch workspace' }))
  expect(await screen.findByText('Sign in to switch workspaces.')).toBeVisible()
  expect(
    screen.queryByRole('link', { name: /Đội Alpha/ }),
  ).not.toBeInTheDocument()
  expect(onUnauthorized).toHaveBeenCalledOnce()
})
