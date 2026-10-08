import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from '@/app/App'
import { memberPageFixture as page } from '@/features/workspaces/membersFixtures'

const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/app/workspaces/team/members']}>
      <App />
    </MemoryRouter>,
  )
}

afterEach(() => vi.unstubAllGlobals())

it('shows real members, the current user and owner role controls', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(page)))
  renderPage()
  expect(
    await screen.findByRole('heading', { name: 'Design team members' }),
  ).toBeVisible()
  expect(screen.getByText('Alice (you)')).toBeVisible()
  expect(screen.getByRole('combobox', { name: 'Role for Bob' })).toHaveValue(
    'admin',
  )
  expect(
    screen.queryByRole('combobox', { name: 'Role for Alice' }),
  ).not.toBeInTheDocument()
})

it('saves a role through the API then refreshes the membership list', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(reply(page))
    .mockResolvedValueOnce(reply({ ...page.members[2], role: 'admin' }))
    .mockResolvedValueOnce(
      reply({
        ...page,
        members: page.members.map((member) =>
          member.user_id === 'carol' ? { ...member, role: 'admin' } : member,
        ),
      }),
    )
  vi.stubGlobal('fetch', fetch)
  const user = userEvent.setup()
  renderPage()
  await user.selectOptions(
    await screen.findByRole('combobox', { name: 'Role for Carol' }),
    'admin',
  )
  await user.click(screen.getByRole('button', { name: 'Save role for Carol' }))
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent('Role updated'),
  )
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    '/workspaces/team/members/carol',
    expect.objectContaining({
      method: 'PATCH',
      body: '{"role":"admin"}',
      credentials: 'same-origin',
    }),
  )
  expect(fetch).toHaveBeenCalledTimes(3)
})

it('does not show role controls to an admin', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(reply({ ...page, current_user_id: 'bob' })),
  )
  renderPage()
  await screen.findByRole('heading', { name: 'Design team members' })
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
})

it.each([401, 404])(
  'clears private member data after a mutation returns %s',
  async (status) => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(reply(page))
        .mockResolvedValueOnce(reply({}, status)),
    )
    const user = userEvent.setup()
    renderPage()
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'Role for Carol' }),
      'admin',
    )
    await user.click(
      screen.getByRole('button', { name: 'Save role for Carol' }),
    )
    await waitFor(() =>
      expect(screen.queryByText('Alice (you)')).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      status === 401 ? 'Sign in' : 'no longer available',
    )
  },
)

it('refreshes permissions after 403 and removes owner controls', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(reply(page))
      .mockResolvedValueOnce(reply({}, 403))
      .mockResolvedValueOnce(
        reply({
          ...page,
          members: page.members.map((member) =>
            member.user_id === 'alice' ? { ...member, role: 'member' } : member,
          ),
        }),
      ),
  )
  const user = userEvent.setup()
  renderPage()
  await user.selectOptions(
    await screen.findByRole('combobox', { name: 'Role for Carol' }),
    'admin',
  )
  await user.click(screen.getByRole('button', { name: 'Save role for Carol' }))
  await waitFor(() =>
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument(),
  )
  expect(screen.getByRole('alert')).toHaveTextContent('permissions')
})

it('reports a successful write separately from a failed refresh', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(reply(page))
      .mockResolvedValueOnce(reply({ ...page.members[2], role: 'admin' }))
      .mockRejectedValueOnce(new Error('Offline')),
  )
  const user = userEvent.setup()
  renderPage()
  await user.selectOptions(
    await screen.findByRole('combobox', { name: 'Role for Carol' }),
    'admin',
  )
  await user.click(screen.getByRole('button', { name: 'Save role for Carol' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('change was saved')
  expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
})

it('prevents duplicate saves and aborts work on unmount', async () => {
  let resolve!: (value: Response) => void
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(reply(page))
    .mockImplementationOnce(
      () =>
        new Promise<Response>((done) => {
          resolve = done
        }),
    )
  vi.stubGlobal('fetch', fetch)
  const user = userEvent.setup()
  const view = renderPage()
  await user.selectOptions(
    await screen.findByRole('combobox', { name: 'Role for Carol' }),
    'admin',
  )
  await user.dblClick(
    screen.getByRole('button', { name: 'Save role for Carol' }),
  )
  expect(fetch).toHaveBeenCalledTimes(2)
  const signal = fetch.mock.calls[1][1].signal as AbortSignal
  view.unmount()
  expect(signal.aborted).toBe(true)
  await act(async () => resolve(reply({ ...page.members[2], role: 'admin' })))
  expect(fetch).toHaveBeenCalledTimes(2)
})
