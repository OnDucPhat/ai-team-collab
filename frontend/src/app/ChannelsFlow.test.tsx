import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  channelFixtures,
  channelWorkspaceFixture,
} from '@/features/channels/channelFixtures'
import type { RealtimeOptions } from '@/lib/realtime'
import { App } from './App'

const sockets = vi.hoisted(() => ({
  options: [] as RealtimeOptions[],
  stop: vi.fn(),
}))
vi.mock('@/lib/realtime', () => ({
  RealtimeClient: class {
    constructor(options: RealtimeOptions) {
      sockets.options.push(options)
    }
    start() {}
    setChannel() {}
    stop() {
      sockets.stop()
    }
  },
}))
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })
const base = '/workspaces/team/channels'
function Location() {
  return <output aria-label="Current route">{useLocation().pathname}</output>
}
function SwitchWorkspace() {
  const navigate = useNavigate()
  return (
    <button
      type="button"
      onClick={() => navigate('/app/workspaces/other/channels')}
    >
      Open another workspace
    </button>
  )
}
function mount(path = '/app/workspaces/team/channels/general') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <Location />
      <SwitchWorkspace />
    </MemoryRouter>,
  )
}
beforeEach(() => {
  sockets.options = []
  sockets.stop.mockClear()
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
})
afterEach(() => vi.unstubAllGlobals())
function api(
  handler?: (
    path: string,
    init?: RequestInit,
  ) => Response | Promise<Response> | undefined,
) {
  const fetch = vi.fn(async (path: string, init?: RequestInit) => {
    const result = handler?.(path, init)
    if (result) return result
    if (path.endsWith('/messages'))
      return reply({ items: [], next_before: null })
    if (path === '/workspaces') return reply([channelWorkspaceFixture])
    if (path === '/workspaces/default') return reply({ workspace_id: 'team' })
    if (path === base) return reply(channelFixtures)
    if (path === `${base}/general`) return reply(channelFixtures[0])
    return reply({}, 404)
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

it('opens the channel sidebar and keeps the Members link separate', async () => {
  api()
  mount()
  expect(await screen.findByRole('heading', { name: 'General' })).toBeVisible()
  expect(screen.getByRole('navigation', { name: 'Channels' })).toBeVisible()
  expect(screen.getByRole('link', { name: 'View members' })).toHaveAttribute(
    'href',
    '/app/workspaces/team/members',
  )
  expect(screen.getByRole('button', { name: 'Create channel' })).toBeEnabled()
})

it('creates a channel with public default, trims its name and selects it', async () => {
  let created = false
  const newChannel = { ...channelFixtures[0], id: 'planning', name: 'Planning' }
  const fetch = api((path, init) => {
    if (path === base && init?.method === 'POST') {
      created = true
      return reply(newChannel, 201)
    }
    if (path === base && created) return reply([...channelFixtures, newChannel])
    if (path === `${base}/planning`) return reply(newChannel)
  })
  const user = userEvent.setup()
  mount('/app/workspaces/team/channels')
  await user.click(
    await screen.findByRole('button', { name: 'Create channel' }),
  )
  const dialog = screen.getByRole('dialog', { name: 'Create channel' })
  await user.type(within(dialog).getByLabelText('Channel name'), '  Planning  ')
  await user.click(within(dialog).getByRole('button', { name: 'Create' }))
  expect(await screen.findByRole('heading', { name: 'Planning' })).toBeVisible()
  expect(fetch).toHaveBeenCalledWith(
    base,
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ name: 'Planning', visibility: 'public' }),
    }),
  )
  expect(screen.getByLabelText('Current route')).toHaveTextContent(
    '/app/workspaces/team/channels/planning',
  )
})

it('renames a channel and receives sidebar updates from another session', async () => {
  let channel = { ...channelFixtures[0], name: 'General' }
  api((path, init) => {
    if (path === `${base}/general` && init?.method === 'PATCH') {
      channel = { ...channel, name: JSON.parse(String(init.body)).name }
      return reply(channel)
    }
    if (path === base) return reply([channel])
    if (path === `${base}/general`) return reply(channel)
  })
  const user = userEvent.setup()
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Rename channel' }),
  )
  const dialog = screen.getByRole('dialog', { name: 'Rename channel' })
  await user.clear(within(dialog).getByLabelText('Channel name'))
  await user.type(within(dialog).getByLabelText('Channel name'), 'Design')
  await user.click(within(dialog).getByRole('button', { name: 'Save name' }))
  expect(await screen.findByRole('heading', { name: 'Design' })).toBeVisible()
  channel = { ...channel, name: 'Updated elsewhere' }
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onEvent?.({
        type: 'channel.list_changed',
        payload: { workspace_id: 'team' },
      }),
  )
  expect(
    await screen.findByRole('heading', { name: 'Updated elsewhere' }),
  ).toBeVisible()
})

it('requires archive confirmation, supports cancellation and removes the channel', async () => {
  let archived = false
  const fetch = api((path, init) => {
    if (path === `${base}/general/archive` && init?.method === 'POST') {
      archived = true
      return reply({
        ...channelFixtures[0],
        archived_at: '2026-10-18T01:00:00Z',
      })
    }
    if (path === base && archived) return reply([])
  })
  const user = userEvent.setup()
  mount()
  const trigger = await screen.findByRole('button', { name: 'Archive channel' })
  await user.click(trigger)
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Cancel',
    }),
  )
  expect(trigger).toHaveFocus()
  expect(fetch.mock.calls.some(([path]) => path.endsWith('/archive'))).toBe(
    false,
  )
  await user.click(trigger)
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Archive',
    }),
  )
  expect(await screen.findByText('No channels yet.')).toBeVisible()
  expect(screen.getByLabelText('Current route')).toHaveTextContent(
    '/app/workspaces/team/channels',
  )
  expect(
    screen.queryByRole('link', { name: 'General' }),
  ).not.toBeInTheDocument()
})

it('shows duplicate validation without discarding the entered name', async () => {
  api((path, init) =>
    path === base && init?.method === 'POST'
      ? reply({ detail: 'Channel name is unavailable.' }, 409)
      : undefined,
  )
  const user = userEvent.setup()
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Create channel' }),
  )
  const dialog = screen.getByRole('dialog', { name: 'Create channel' })
  await user.type(within(dialog).getByLabelText('Channel name'), 'GENERAL')
  await user.click(within(dialog).getByRole('button', { name: 'Create' }))
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'already in use',
  )
  expect(within(dialog).getByLabelText('Channel name')).toHaveValue('GENERAL')
})

it('hides management controls when the server denies management', async () => {
  const channel = { ...channelFixtures[0], can_manage: false }
  api((path) =>
    path === base
      ? reply([channel])
      : path === `${base}/general`
        ? reply(channel)
        : undefined,
  )
  mount()
  await screen.findByRole('heading', { name: 'General' })
  expect(
    screen.queryByRole('button', { name: 'Rename channel' }),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Archive channel' }),
  ).not.toBeInTheDocument()
})

it.each(['member', 'admin', 'owner'])(
  'offers private creation only to admins and owners (%s)',
  async (role) => {
    const canManage = role !== 'member'
    let created = false
    const channel = {
      ...channelFixtures[0],
      visibility: canManage ? 'private' : 'public',
      can_manage: canManage,
    }
    const fetch = api((path, init) => {
      if (path.endsWith('/messages'))
        return reply({ items: [], next_before: null })
      if (path === '/workspaces')
        return reply([{ ...channelWorkspaceFixture, role }])
      if (path === base && init?.method === 'POST') {
        created = true
        return reply(channel, 201)
      }
      if (path === base) return reply(created ? [channel] : [])
    })
    const user = userEvent.setup()
    mount('/app/workspaces/team/channels')
    await user.click(
      await screen.findByRole('button', { name: 'Create channel' }),
    )
    const dialog = screen.getByRole('dialog', { name: 'Create channel' })
    const privateOption = within(dialog).getByRole('radio', {
      name: 'Private',
    })
    if (canManage) {
      expect(privateOption).toBeEnabled()
      await user.click(privateOption)
    } else {
      expect(privateOption).toBeDisabled()
      expect(
        within(dialog).getByText(
          'Only workspace admins and owners can create private channels.',
        ),
      ).toBeVisible()
    }
    await user.type(within(dialog).getByLabelText('Channel name'), 'General')
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    await screen.findByRole('heading', { name: 'General' })
    expect(fetch).toHaveBeenCalledWith(
      base,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          name: 'General',
          visibility: canManage ? 'private' : 'public',
        }),
      }),
    )
    if (canManage)
      expect(
        screen.getByRole('button', { name: 'Rename channel' }),
      ).toBeVisible()
    else {
      expect(
        screen.queryByRole('button', { name: 'Rename channel' }),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Archive channel' }),
      ).not.toBeInTheDocument()
    }
  },
)

it('does not silently create a public channel when private creation permission is revoked', async () => {
  let role = 'admin'
  const fetch = api((path) =>
    path === '/workspaces'
      ? reply([{ ...channelWorkspaceFixture, role }])
      : undefined,
  )
  const user = userEvent.setup()
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Create channel' }),
  )
  const dialog = screen.getByRole('dialog', { name: 'Create channel' })
  await user.type(within(dialog).getByLabelText('Channel name'), 'Secret')
  await user.click(within(dialog).getByRole('radio', { name: 'Private' }))
  role = 'member'
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onReady?.(),
  )
  await waitFor(() =>
    expect(
      within(dialog).getByRole('radio', { name: 'Private' }),
    ).toBeDisabled(),
  )
  await user.click(within(dialog).getByRole('button', { name: 'Create' }))
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'Only workspace admins and owners',
  )
  expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
    false,
  )
})

it.each([401, 404])(
  'clears the sidebar when access is lost (%s)',
  async (status) => {
    let lost = false
    api((path) =>
      path.startsWith(base) && lost ? reply({}, status) : undefined,
    )
    mount()
    await screen.findByRole('heading', { name: 'General' })
    lost = true
    act(() =>
      sockets.options
        .filter((options) => options.onReady)
        .at(-1)
        ?.onReady?.(),
    )
    await waitFor(() =>
      expect(
        screen.queryByRole('link', { name: 'General' }),
      ).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('alert')).toBeVisible()
    if (status === 401)
      expect(screen.getByRole('link', { name: 'Sign in' })).toBeVisible()
  },
)

it('retries a failed load and stops its socket on unmount', async () => {
  let offline = true
  api((path) =>
    path === base && offline ? Promise.reject(new Error('offline')) : undefined,
  )
  const user = userEvent.setup()
  const view = mount()
  await user.click(await screen.findByRole('button', { name: 'Try again' }))
  offline = false
  await user.click(await screen.findByRole('button', { name: 'Try again' }))
  await screen.findByRole('heading', { name: 'General' })
  view.unmount()
  expect(sockets.stop).toHaveBeenCalled()
})

it('keeps a saved result visible when its refresh fails', async () => {
  let saved = false
  api((path, init) => {
    if (path === base && init?.method === 'POST') {
      saved = true
      return reply({ ...channelFixtures[0], id: 'new', name: 'New' }, 201)
    }
    if (path === base && saved) return Promise.reject(new Error('offline'))
  })
  const user = userEvent.setup()
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Create channel' }),
  )
  const dialog = screen.getByRole('dialog', { name: 'Create channel' })
  await user.type(within(dialog).getByLabelText('Channel name'), 'New')
  await user.click(within(dialog).getByRole('button', { name: 'Create' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Your change was saved',
  )
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('prevents duplicate submissions and reconciles an uncertain write before retry', async () => {
  let reject!: (reason: Error) => void
  const pending = new Promise<Response>((_, fail) => {
    reject = fail
  })
  let written = false
  const fetch = api((path, init) => {
    if (path === base && init?.method === 'POST') {
      written = true
      return pending
    }
    if (path === base && written)
      return reply([
        ...channelFixtures,
        { ...channelFixtures[0], id: 'new', name: 'New' },
      ])
  })
  const user = userEvent.setup()
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Create channel' }),
  )
  const dialog = screen.getByRole('dialog', { name: 'Create channel' })
  await user.type(within(dialog).getByLabelText('Channel name'), 'New')
  await user.dblClick(within(dialog).getByRole('button', { name: 'Create' }))
  expect(within(dialog).getByRole('button', { name: 'Saving…' })).toBeDisabled()
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
  expect(
    fetch.mock.calls.filter(([, init]) => init?.method === 'POST'),
  ).toHaveLength(1)
  act(() => reject(new Error('response lost')))
  expect(await screen.findByRole('link', { name: 'New' })).toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent('could not confirm')
})

it('discards a late response after switching workspaces', async () => {
  let resolve!: (response: Response) => void
  let oldSignal: AbortSignal | undefined
  const delayed = new Promise<Response>((done) => {
    resolve = done
  })
  api((path, init) => {
    if (path.endsWith('/messages'))
      return reply({ items: [], next_before: null })
    if (path === '/workspaces')
      return reply([
        channelWorkspaceFixture,
        { ...channelWorkspaceFixture, id: 'other', name: 'Other team' },
      ])
    if (path === base) {
      oldSignal = init?.signal as AbortSignal
      return delayed
    }
    if (path === '/workspaces/other/channels') return reply([])
  })
  const user = userEvent.setup()
  mount()
  await waitFor(() => expect(oldSignal).toBeDefined())
  await user.click(
    screen.getByRole('button', { name: 'Open another workspace' }),
  )
  expect(
    await screen.findByRole('heading', { name: 'Other team' }),
  ).toBeVisible()
  expect(oldSignal?.aborted).toBe(true)
  await act(async () => resolve(reply(channelFixtures)))
  expect(
    screen.queryByRole('link', { name: 'General' }),
  ).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Other team' })).toBeVisible()
})

it('removes a remotely archived channel and reloads after reconnect', async () => {
  let archived = false
  const fetch = api((path) =>
    path === base && archived ? reply([]) : undefined,
  )
  mount()
  await screen.findByRole('heading', { name: 'General' })
  const calls = fetch.mock.calls.length
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onEvent?.({
        type: 'channel.list_changed',
        payload: { workspace_id: 'unrelated' },
      }),
  )
  expect(fetch.mock.calls).toHaveLength(calls)
  archived = true
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onEvent?.({
        type: 'channel.list_changed',
        payload: { workspace_id: 'team' },
      }),
  )
  expect(await screen.findByText('No channels yet.')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Rename channel' }),
  ).not.toBeInTheDocument()
  archived = false
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onReady?.(),
  )
  expect(await screen.findByRole('heading', { name: 'General' })).toBeVisible()
})

it('refreshes management permissions after a rejected rename', async () => {
  let rejected = false
  api((path, init) => {
    if (path === `${base}/general` && init?.method === 'PATCH') {
      rejected = true
      return reply({}, 403)
    }
    if (path === base && rejected)
      return reply([{ ...channelFixtures[0], can_manage: false }])
  })
  const user = userEvent.setup()
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Rename channel' }),
  )
  const dialog = screen.getByRole('dialog', { name: 'Rename channel' })
  await user.click(within(dialog).getByRole('button', { name: 'Save name' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'permissions changed',
  )
  expect(
    screen.queryByRole('button', { name: 'Rename channel' }),
  ).not.toBeInTheDocument()
})

it('rechecks access when the socket closes and ignores a late write after session loss', async () => {
  let expired = false
  let resolve!: (response: Response) => void
  const pending = new Promise<Response>((done) => {
    resolve = done
  })
  api((path, init) => {
    if (path === base && init?.method === 'POST') return pending
    if (path === base && expired) return reply({}, 401)
  })
  const user = userEvent.setup()
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Create channel' }),
  )
  const dialog = screen.getByRole('dialog', { name: 'Create channel' })
  await user.type(within(dialog).getByLabelText('Channel name'), 'New')
  await user.click(within(dialog).getByRole('button', { name: 'Create' }))
  expired = true
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onState?.('closed'),
  )
  expect(await screen.findByRole('link', { name: 'Sign in' })).toBeVisible()
  expired = false
  await act(async () =>
    resolve(reply({ ...channelFixtures[0], id: 'new', name: 'New' }, 201)),
  )
  expect(screen.getByRole('link', { name: 'Sign in' })).toBeVisible()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('link', { name: 'General' }),
  ).not.toBeInTheDocument()
  expect(screen.getByLabelText('Current route')).toHaveTextContent(
    '/channels/general',
  )
})
