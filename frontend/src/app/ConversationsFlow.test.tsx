import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  channelFixtures,
  channelWorkspaceFixture,
} from '@/features/channels/channelFixtures'
import {
  conversationFixtures,
  peopleFixtures,
} from '@/features/conversations/conversationFixtures'
import type { RealtimeOptions } from '@/lib/realtime'
import { App } from './App'

const sockets = vi.hoisted(() => ({ options: [] as RealtimeOptions[] }))
vi.mock('@/lib/realtime', () => ({
  RealtimeClient: class {
    constructor(options: RealtimeOptions) {
      sockets.options.push(options)
    }
    start() {}
    setChannel() {}
    stop() {}
  },
}))
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })
const conversations = '/workspaces/team/conversations'
const people = {
  workspace: { id: 'team', name: 'Project team' },
  current_user_id: 'ada',
  members: peopleFixtures.map((member) => ({
    ...member,
    role: 'member',
    joined_at: '2026-10-18T00:00:00Z',
  })),
}

function Location() {
  return <output aria-label="Current route">{useLocation().pathname}</output>
}
function mount(path = '/app/workspaces/team/messages') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <Location />
    </MemoryRouter>,
  )
}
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
    if (path === '/workspaces/team/members') return reply(people)
    if (path === conversations) return reply(conversationFixtures)
    if (path === '/workspaces/team/channels') return reply(channelFixtures)
    return reply({}, 404)
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}
beforeEach(() => {
  sockets.options = []
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
})
afterEach(() => vi.unstubAllGlobals())

it('lists direct and group conversations named after the other people', async () => {
  api()
  mount()
  const list = await screen.findByRole('navigation', {
    name: 'Direct messages',
  })
  expect(
    within(list)
      .getAllByRole('link')
      .map((link) => link.textContent),
  ).toEqual(['Bob', 'Bob, Cy3 people'])
  expect(
    screen.getByRole('heading', { name: 'Project team' }),
  ).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Channels' })).toHaveAttribute(
    'href',
    '/app/workspaces/team/channels',
  )
})

it('opens a conversation with the shared message thread', async () => {
  const fetch = api()
  mount('/app/workspaces/team/messages/group-1')
  expect(
    await screen.findByRole('heading', { name: 'Bob, Cy', level: 2 }),
  ).toBeInTheDocument()
  expect(await screen.findByRole('textbox', { name: 'Message' })).toBeEnabled()
  expect(fetch).toHaveBeenCalledWith(
    '/workspaces/team/channels/group-1/messages',
    expect.anything(),
  )
  expect(
    screen.getByRole('link', { name: 'Bob, Cy 3 people' }),
  ).toHaveAttribute('aria-current', 'page')
})

it('starts a direct message and opens it', async () => {
  const user = userEvent.setup()
  let posted: unknown
  api((path, init) => {
    if (path === conversations && init?.method === 'POST') {
      posted = JSON.parse(String(init.body))
      return reply(conversationFixtures[0], 201)
    }
  })
  mount()
  await user.click(await screen.findByRole('button', { name: 'New message' }))
  const dialog = screen.getByRole('dialog', { name: 'New message' })
  expect(
    within(dialog)
      .getAllByRole('checkbox')
      .map(
        (box) =>
          box.getAttribute('aria-label') ?? box.closest('label')?.textContent,
      ),
  ).toEqual(['Bob', 'Cy'])
  await user.click(within(dialog).getByRole('button', { name: 'Start' }))
  expect(within(dialog).getByRole('alert')).toHaveTextContent(
    'Choose at least one person.',
  )
  await user.click(within(dialog).getByRole('checkbox', { name: 'Bob' }))
  await user.click(within(dialog).getByRole('button', { name: 'Start' }))
  await waitFor(() =>
    expect(
      screen.getByRole('status', { name: 'Current route' }),
    ).toHaveTextContent('/app/workspaces/team/messages/dm-bob'),
  )
  expect(posted).toEqual({ user_ids: ['bob'] })
  expect(
    screen.queryByRole('dialog', { name: 'New message' }),
  ).not.toBeInTheDocument()
})

it('filters people and starts a group conversation', async () => {
  const user = userEvent.setup()
  let posted: unknown
  api((path, init) => {
    if (path === conversations && init?.method === 'POST') {
      posted = JSON.parse(String(init.body))
      return reply(conversationFixtures[1], 200)
    }
  })
  mount()
  await user.click(await screen.findByRole('button', { name: 'New message' }))
  const dialog = screen.getByRole('dialog', { name: 'New message' })
  await user.type(
    within(dialog).getByRole('searchbox', { name: 'Find people' }),
    'c',
  )
  expect(within(dialog).queryByRole('checkbox', { name: 'Bob' })).toBeNull()
  await user.click(within(dialog).getByRole('checkbox', { name: 'Cy' }))
  await user.clear(
    within(dialog).getByRole('searchbox', { name: 'Find people' }),
  )
  await user.click(within(dialog).getByRole('checkbox', { name: 'Bob' }))
  expect(within(dialog).getByText('2 selected')).toBeInTheDocument()
  await user.click(within(dialog).getByRole('button', { name: 'Start' }))
  await waitFor(() =>
    expect(
      screen.getByRole('status', { name: 'Current route' }),
    ).toHaveTextContent('/app/workspaces/team/messages/group-1'),
  )
  expect(posted).toEqual({ user_ids: ['cy', 'bob'] })
})

it('keeps the dialog open when a person can no longer be messaged', async () => {
  const user = userEvent.setup()
  api((path, init) => {
    if (path === conversations && init?.method === 'POST') return reply({}, 404)
  })
  mount()
  await user.click(await screen.findByRole('button', { name: 'New message' }))
  const dialog = screen.getByRole('dialog', { name: 'New message' })
  await user.click(within(dialog).getByRole('checkbox', { name: 'Bob' }))
  await user.click(within(dialog).getByRole('button', { name: 'Start' }))
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    'Someone you chose is no longer in this workspace.',
  )
})

it('refreshes the list when the server reports a conversation change', async () => {
  let items: readonly unknown[] = [conversationFixtures[0]]
  api((path) => {
    if (path === conversations) return reply(items)
  })
  mount()
  const list = await screen.findByRole('navigation', {
    name: 'Direct messages',
  })
  expect(within(list).getAllByRole('link')).toHaveLength(1)
  items = conversationFixtures
  const socket = sockets.options.find((options) => options.onEvent)!
  act(() =>
    socket.onEvent?.({
      type: 'channel.list_changed',
      payload: { workspace_id: 'team' },
    }),
  )
  await waitFor(() => expect(within(list).getAllByRole('link')).toHaveLength(2))
})

it('explains an unavailable conversation and an expired session', async () => {
  api()
  const { unmount } = mount('/app/workspaces/team/messages/gone')
  expect(
    await screen.findByRole('heading', { name: 'Conversation unavailable' }),
  ).toBeInTheDocument()
  unmount()
  api((path) => {
    if (path === conversations) return reply({}, 401)
  })
  mount()
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Sign in to view your direct messages.',
  )
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
    'href',
    '/login',
  )
})

it('links from channels to direct messages', async () => {
  api()
  mount('/app/workspaces/team/channels')
  expect(
    await screen.findByRole('link', { name: 'Direct messages' }),
  ).toHaveAttribute('href', '/app/workspaces/team/messages')
})

function activity(
  conversationId: string,
  fromMe = false,
  workspaceId = 'team',
) {
  for (const socket of sockets.options)
    act(() =>
      socket.onEvent?.({
        type: 'conversation.activity',
        payload: {
          workspace_id: workspaceId,
          conversation_id: conversationId,
          from_me: fromMe,
        },
      }),
    )
}

it('re-sorts the list and marks unread conversations when a message arrives', async () => {
  const user = userEvent.setup()
  let items: readonly (typeof conversationFixtures)[number][] =
    conversationFixtures
  api((path) => {
    if (path === conversations) return reply(items)
  })
  mount('/app/workspaces/team/messages/dm-bob')
  const list = await screen.findByRole('navigation', {
    name: 'Direct messages',
  })
  await screen.findByRole('textbox', { name: 'Message' })
  items = [conversationFixtures[1], conversationFixtures[0]]
  activity('group-1')
  await waitFor(() =>
    expect(
      within(list)
        .getAllByRole('link')
        .map((link) => link.getAttribute('aria-label')),
    ).toEqual(['Bob, Cy 3 people, new messages', 'Bob']),
  )
  // Activity in the open conversation, or sent by the viewer, is not unread.
  activity('dm-bob')
  activity('group-1', true, 'other')
  expect(within(list).getByRole('link', { name: 'Bob' })).toBeInTheDocument()
  await user.click(
    within(list).getByRole('link', { name: 'Bob, Cy 3 people, new messages' }),
  )
  expect(
    await within(list).findByRole('link', { name: 'Bob, Cy 3 people' }),
  ).toHaveAttribute('aria-current', 'page')
})

it('ignores my own messages and other workspaces when marking unread', async () => {
  api()
  mount()
  const list = await screen.findByRole('navigation', {
    name: 'Direct messages',
  })
  activity('group-1', true)
  activity('dm-bob', false, 'other')
  await act(async () => {})
  expect(
    within(list)
      .getAllByRole('link')
      .map((link) => link.getAttribute('aria-label')),
  ).toEqual(['Bob', 'Bob, Cy 3 people'])
})

it('shows new direct messages on the channels page', async () => {
  const user = userEvent.setup()
  api()
  mount('/app/workspaces/team/channels')
  const link = await screen.findByRole('link', { name: 'Direct messages' })
  activity('dm-bob', true)
  activity('dm-bob', false, 'other')
  expect(link).toHaveAccessibleName('Direct messages')
  activity('dm-bob')
  await waitFor(() =>
    expect(link).toHaveAccessibleName('Direct messages, new messages'),
  )
  await user.click(link)
  expect(
    await screen.findByRole('navigation', { name: 'Direct messages' }),
  ).toBeInTheDocument()
})
