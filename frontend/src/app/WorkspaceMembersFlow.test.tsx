import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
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

const originalDialogMethods = Object.getOwnPropertyDescriptors(
  HTMLDialogElement.prototype,
)
beforeEach(() => {
  // jsdom does not implement the native dialog lifecycle; browsers are checked separately.
  Object.defineProperties(HTMLDialogElement.prototype, {
    showModal: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = true
      },
    },
    close: {
      configurable: true,
      value: function (this: HTMLDialogElement) {
        this.open = false
      },
    },
  })
})

afterEach(() => {
  for (const key of ['showModal', 'close'] as const) {
    const original = originalDialogMethods[key]
    if (original)
      Object.defineProperty(HTMLDialogElement.prototype, key, original)
    else Reflect.deleteProperty(HTMLDialogElement.prototype, key)
  }
})

it('shows real members, the current user and owner role controls', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(page)))
  renderPage()
  expect(
    await screen.findByRole('heading', { name: 'Design team members' }),
  ).toBeVisible()
  expect(screen.getByText('Alice (you)')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Send invitation' })).toBeVisible()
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
    expect(
      screen.getByRole('status', { name: 'Member updates' }),
    ).toHaveTextContent('Role updated'),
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
  expect(screen.getByRole('button', { name: 'Send invitation' })).toBeVisible()
})

it('does not offer invitations to a regular member', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(reply({ ...page, current_user_id: 'carol' })),
  )
  renderPage()
  await screen.findByRole('heading', { name: 'Design team members' })
  expect(
    screen.queryByRole('button', { name: 'Send invitation' }),
  ).not.toBeInTheDocument()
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

it('cancels removal with Escape and restores keyboard focus', async () => {
  const fetch = vi.fn().mockResolvedValue(reply(page))
  vi.stubGlobal('fetch', fetch)
  const user = userEvent.setup()
  renderPage()
  const remove = await screen.findByRole('button', { name: 'Remove Carol' })
  await user.click(remove)
  const dialog = screen.getByRole('alertdialog', { name: 'Remove Carol?' })
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
  fireEvent(dialog, new Event('cancel', { cancelable: true }))
  expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  expect(remove).toHaveFocus()
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('removes a member only after confirmation and reloads the list', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(reply(page))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(
      reply({
        ...page,
        members: page.members.filter((member) => member.user_id !== 'carol'),
      }),
    )
  vi.stubGlobal('fetch', fetch)
  const user = userEvent.setup()
  renderPage()
  await user.click(await screen.findByRole('button', { name: 'Remove Carol' }))
  expect(fetch).toHaveBeenCalledTimes(1)
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Remove member',
    }),
  )
  await waitFor(() =>
    expect(
      screen.getByRole('status', { name: 'Member updates' }),
    ).toHaveTextContent('Member removed'),
  )
  expect(screen.queryByText('Carol')).not.toBeInTheDocument()
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    '/workspaces/team/members/carol',
    expect.objectContaining({ method: 'DELETE', credentials: 'same-origin' }),
  )
})

it('allows an admin to remove members but not owners or themselves', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(reply({ ...page, current_user_id: 'bob' })),
  )
  renderPage()
  expect(
    await screen.findByRole('button', { name: 'Remove Carol' }),
  ).toBeEnabled()
  expect(
    screen.queryByRole('button', { name: 'Remove Alice' }),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Remove Bob' }),
  ).not.toBeInTheDocument()
})

it('guides the last owner to promote someone before leaving', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(reply(page)))
  renderPage()
  expect(
    await screen.findByRole('button', { name: 'Leave workspace' }),
  ).toBeDisabled()
  expect(
    screen.getByText(/Make another member an owner before leaving/),
  ).toBeVisible()
})

it('leaves as the current user then returns to the workspace list', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(reply({ ...page, current_user_id: 'carol' }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
    .mockResolvedValueOnce(reply([]))
  vi.stubGlobal('fetch', fetch)
  const user = userEvent.setup()
  renderPage()
  await user.click(
    await screen.findByRole('button', { name: 'Leave workspace' }),
  )
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Leave workspace',
    }),
  )
  expect(
    await screen.findByRole('heading', { name: 'Your workspaces' }),
  ).toBeVisible()
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    '/workspaces/team/members/me',
    expect.objectContaining({ method: 'DELETE' }),
  )
})

it('handles a concurrent last-owner conflict without claiming success', async () => {
  const multipleOwners = {
    ...page,
    members: page.members.map((member) =>
      member.user_id === 'bob' ? { ...member, role: 'owner' } : member,
    ),
  }
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(reply(multipleOwners))
      .mockResolvedValueOnce(reply({}, 409))
      .mockResolvedValueOnce(reply(page)),
  )
  const user = userEvent.setup()
  renderPage()
  await user.click(
    await screen.findByRole('button', { name: 'Leave workspace' }),
  )
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Leave workspace',
    }),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'at least one owner',
  )
  expect(screen.getByRole('button', { name: 'Leave workspace' })).toBeDisabled()
})

vi.mock('@/features/workspaces/workspacePreferences', () => ({
  getDefaultWorkspace: async () => null,
  setDefaultWorkspace: async (id: string | null) => id,
  workspacePath: (id: string) =>
    `/app/workspaces/${encodeURIComponent(id)}/channels`,
}))
