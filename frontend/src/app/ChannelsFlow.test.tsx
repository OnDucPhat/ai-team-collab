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
    setTyping() {}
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
    <>
      <button
        type="button"
        onClick={() => navigate('/app/workspaces/other/channels')}
      >
        Open another workspace
      </button>
      <button
        type="button"
        onClick={() => navigate('/app/workspaces/team/channels/other')}
      >
        Open another channel
      </button>
    </>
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

it('clears a denied suggestion and lets the user reload canonical conversation access', async () => {
  const user = userEvent.setup()
  const message = {
    id: 'source',
    channel_id: 'general',
    author_id: 'ada',
    author_name: 'Ada',
    content: 'Protected source',
    created_at: '2026-11-12T00:00:00Z',
  }
  api((path) => {
    if (path === `${base}/general/ai-capabilities`)
      return reply({ enabled: true })
    if (path.includes('/messages/reactions?'))
      return reply({ items: [{ message_id: 'source', reactions: [] }] })
    if (path === `${base}/general/tasks`) return reply([])
    if (path === `${base}/general/messages`)
      return reply({ items: [message], next_before: null })
    if (path.endsWith('/suggest-task')) return reply({}, 404)
  })
  mount()
  await user.click(await screen.findByRole('button', { name: 'Suggest task' }))
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Suggest task' }),
    ).not.toBeInTheDocument(),
  )
  expect(screen.queryByText('Protected source')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Refresh messages' }))
  expect(await screen.findByText('Protected source')).toBeVisible()
})

it.each(['root', 'reply', 'search'])(
  'creates a reviewed task from a %s and refreshes the board',
  async (kind) => {
    const user = userEvent.setup()
    const root = {
      id: 'm-root',
      channel_id: 'general',
      author_id: 'ada',
      author_name: 'Ada',
      content: 'Prepare a report',
      created_at: '2026-11-12T00:00:00Z',
      parent_message_id: null,
      reply_count: 1,
    }
    const child = {
      ...root,
      id: 'm-reply',
      parent_message_id: root.id,
      content: 'Write the draft',
      reply_count: 0,
    }
    const tasks: unknown[] = []
    const fetch = api((path, init) => {
      if (path === `${base}/general/tasks`) {
        if (init?.method === 'POST') {
          const task = {
            ...JSON.parse(init.body as string),
            id: 'task-created',
            workspace_id: 'team',
            channel_id: 'general',
          }
          tasks.push(task)
          return reply(task, 201)
        }
        return reply(tasks)
      }
      if (path === `${base}/general/ai-capabilities`)
        return reply({ enabled: true })
      if (path.endsWith('/suggest-task'))
        return reply({
          suggestion: {
            title: 'Draft task',
            description: 'Review this description',
          },
        })
      if (path === `${base}/general/messages`)
        return reply({ items: [root], next_before: null })
      if (path.includes('/messages/search?'))
        return reply({ items: [child], next_before: null })
      if (path.endsWith('/m-root/replies'))
        return reply({ items: [child], next_before: null, parent: root })
      if (path.includes('/messages/reactions?'))
        return reply({
          items: new URL(path, 'http://test').searchParams
            .getAll('message_ids')
            .map((message_id) => ({ message_id, reactions: [] })),
        })
    })
    mount()
    await screen.findByText(root.content)
    if (kind === 'reply') {
      await user.click(screen.getByRole('button', { name: '1 reply' }))
      await screen.findByText(child.content)
    } else if (kind === 'search') {
      await user.type(screen.getByRole('searchbox'), 'draft')
      await user.click(screen.getByRole('button', { name: 'Search messages' }))
      await screen.findByText(child.content)
    }
    const article = screen
      .getByText(kind === 'root' ? root.content : child.content)
      .closest('article') as HTMLElement
    await user.click(
      within(article).getByRole('button', { name: 'Suggest task' }),
    )
    const dialog = await screen.findByRole('dialog', { name: 'Suggest task' })
    const title = within(dialog).getByRole('textbox', { name: 'Task title' })
    await waitFor(() => expect(title).toHaveValue('Draft task'))
    expect(tasks).toHaveLength(0)
    await user.clear(title)
    await user.type(title, 'Reviewed task')
    await user.click(
      within(dialog).getByRole('button', { name: 'Create task' }),
    )
    expect(
      await screen.findByRole('heading', { name: 'Reviewed task' }),
    ).toBeVisible()
    expect(
      screen.queryByRole('dialog', { name: 'Suggest task' }),
    ).not.toBeInTheDocument()
    expect(tasks).toHaveLength(1)
    const request = fetch.mock.calls.find(([path]) =>
      String(path).endsWith('/suggest-task'),
    )
    expect(request?.[0]).toContain(
      kind === 'root' ? 'm-root/suggest-task' : 'm-reply/suggest-task',
    )
  },
)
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

it('refreshes notification counts through the existing channel socket', async () => {
  let unread = 1
  const fetch = api((path) =>
    path === '/workspaces/team/notifications'
      ? reply({ items: [], next_before: null, unread_count: unread })
      : undefined,
  )
  mount()
  expect(
    await screen.findByRole(
      'button',
      { name: 'Notifications (1 unread)' },
      { timeout: 3000 },
    ),
  ).toBeVisible()
  unread = 2
  const channelSocket = sockets.options.find((options) => options.onReady)!
  act(() =>
    channelSocket.onEvent?.({
      type: 'notification.changed',
      payload: { workspace_id: 'other' },
    }),
  )
  expect(
    screen.queryByRole('button', { name: 'Notifications (2 unread)' }),
  ).not.toBeInTheDocument()
  act(() =>
    channelSocket.onEvent?.({
      type: 'notification.changed',
      payload: { workspace_id: 'team' },
    }),
  )
  expect(
    await screen.findByRole('button', { name: 'Notifications (2 unread)' }),
  ).toBeVisible()
  const calls = fetch.mock.calls.filter(
    ([path]) => path === '/workspaces/team/notifications',
  ).length
  act(() => channelSocket.onReady?.())
  await waitFor(() =>
    expect(
      fetch.mock.calls.filter(
        ([path]) => path === '/workspaces/team/notifications',
      ).length,
    ).toBeGreaterThan(calls),
  )
})

it('opens a mentioned message again after returning to latest history', async () => {
  const user = userEvent.setup()
  const message = {
    id: 'old-message',
    channel_id: 'general',
    author_id: 'ada',
    author_name: 'Ada',
    content: 'Please review this mention',
    created_at: '2026-11-05T00:00:00Z',
  }
  api((path) => {
    if (path === '/workspaces/team/notifications')
      return reply({
        items: [
          {
            id: 'n1',
            message_id: message.id,
            channel_id: 'general',
            channel_name: 'General',
            parent_message_id: null,
            author_name: 'Ada',
            content: message.content,
            created_at: message.created_at,
            read_at: null,
          },
        ],
        next_before: null,
        unread_count: 1,
      })
    if (path.endsWith('/context'))
      return reply({ items: [message], next_before: null })
    if (path.includes('/messages/reactions?'))
      return reply({ items: [{ message_id: message.id, reactions: [] }] })
  })
  mount()
  const composer = await screen.findByRole('textbox', { name: 'Message' })
  await user.type(composer, 'Keep this draft')
  await user.click(
    await screen.findByRole('button', { name: 'Notifications (1 unread)' }),
  )
  await user.click(screen.getByRole('link', { name: 'Open message' }))
  expect(
    await screen.findByRole('article', { name: 'Selected message' }),
  ).toHaveTextContent(message.content)
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
    'Keep this draft',
  )
  await user.click(
    screen.getByRole('button', { name: 'Back to latest messages' }),
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('article', { name: 'Selected message' }),
    ).not.toBeInTheDocument(),
  )
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
    'Keep this draft',
  )
  await user.click(
    screen.getByRole('button', { name: 'Notifications (1 unread)' }),
  )
  await user.click(screen.getByRole('link', { name: 'Open message' }))
  expect(
    await screen.findByRole('article', { name: 'Selected message' }),
  ).toHaveTextContent(message.content)
})

it('uses current announcement capabilities and ignores a stale permissive refresh', async () => {
  let canPost = true
  let delay = false
  let finish!: (response: Response) => void
  api((path) => {
    if (path === base) {
      if (delay) {
        delay = false
        return new Promise<Response>((resolve) => {
          finish = resolve
        })
      }
      return reply([
        { ...channelFixtures[0], type: 'announcement', can_post: canPost },
      ])
    }
  })
  mount()
  const composer = await screen.findByRole('textbox', { name: 'Message' })
  expect(composer).toBeEnabled()
  expect(
    screen.getByRole('link', { name: 'General Announcement' }),
  ).toBeVisible()
  const channelSocket = sockets.options.find((options) => options.onReady)!
  delay = true
  act(() => channelSocket.onReady?.())
  await waitFor(() => expect(finish).toBeDefined())
  canPost = false
  act(() =>
    channelSocket.onEvent?.({
      type: 'channel.list_changed',
      payload: { workspace_id: 'team' },
    }),
  )
  await waitFor(() => expect(composer).toBeDisabled())
  await act(async () =>
    finish(
      reply([{ ...channelFixtures[0], type: 'announcement', can_post: true }]),
    ),
  )
  expect(composer).toBeDisabled()
  canPost = true
  act(() => channelSocket.onReady?.())
  await waitFor(() => expect(composer).toBeEnabled())
})

it.each([{ type: 'voice' }, { can_post: 'true' }, { can_post: undefined }])(
  'fails closed on a malformed posting contract %j',
  async (invalid) => {
    api((path) =>
      path === base
        ? reply([{ ...channelFixtures[0], ...invalid }])
        : undefined,
    )
    mount()
    expect(await screen.findByRole('alert')).toHaveTextContent('could not load')
    expect(
      screen.queryByRole('textbox', { name: 'Message' }),
    ).not.toBeInTheDocument()
  },
)

async function organizationAction(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    await screen.findByRole('button', { name: 'Channel actions' }),
  )
  return screen.getByRole('menuitem', { name: 'Organize channel' })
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

it('refreshes privacy labels and private-only categories from the authoritative channel list', async () => {
  let visibility: 'public' | 'private' = 'public'
  let visible = true
  api((path) =>
    path === base
      ? reply(
          visible
            ? [{ ...channelFixtures[0], category: 'Projects', visibility }]
            : [],
        )
      : undefined,
  )
  const user = userEvent.setup()
  mount()
  const sidebar = await screen.findByRole('navigation', { name: 'Channels' })
  expect(within(sidebar).getByRole('link', { name: 'General' })).toBeVisible()
  visibility = 'private'
  await user.click(screen.getByRole('button', { name: 'Refresh channels' }))
  expect(
    await within(sidebar).findByRole('link', {
      name: 'General Private',
    }),
  ).toBeVisible()
  await user.click(within(sidebar).getByRole('button', { name: 'Projects' }))
  visibility = 'public'
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onEvent?.({
        type: 'channel.list_changed',
        payload: { workspace_id: 'team' },
      }),
  )
  await waitFor(() =>
    expect(within(sidebar).queryByText('Private')).not.toBeInTheDocument(),
  )
  expect(
    within(sidebar).getByRole('button', { name: 'Projects' }),
  ).toHaveAttribute('aria-expanded', 'false')
  await user.click(within(sidebar).getByRole('button', { name: 'Projects' }))
  expect(
    within(sidebar).getByRole('link', { name: 'General' }),
  ).toHaveAttribute('aria-current', 'page')
  visibility = 'private'
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onReady?.(),
  )
  expect(
    await within(sidebar).findByRole('link', {
      name: 'General Private',
    }),
  ).toBeVisible()
  visible = false
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onEvent?.({
        type: 'channel.list_changed',
        payload: { workspace_id: 'team' },
      }),
  )
  expect(await within(sidebar).findByText('No channels yet.')).toBeVisible()
  expect(
    within(sidebar).queryByRole('button', { name: 'Projects' }),
  ).not.toBeInTheDocument()
  expect(within(sidebar).queryByText('Private')).not.toBeInTheDocument()
  expect(
    screen.getByRole('heading', { name: 'Channel unavailable' }),
  ).toBeVisible()
  visible = true
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onReady?.(),
  )
  expect(
    await within(sidebar).findByRole('link', {
      name: 'General Private',
    }),
  ).toBeVisible()
  visible = false
  await user.click(screen.getByRole('button', { name: 'Refresh channels' }))
  expect(await within(sidebar).findByText('No channels yet.')).toBeVisible()
  expect(within(sidebar).queryByRole('link')).not.toBeInTheDocument()
  expect(
    within(sidebar).queryByRole('button', { name: 'Projects' }),
  ).not.toBeInTheDocument()
})

it('groups visible channels and collapses by mouse and keyboard while retaining selection and refresh state', async () => {
  const channel = { ...channelFixtures[0], category: 'Projects', sort: 2 }
  api((path) =>
    path === base
      ? reply([channel, { ...channel, id: 'other', name: 'Other' }])
      : undefined,
  )
  const user = userEvent.setup()
  const view = mount()
  const toggle = await screen.findByRole('button', {
    name: 'Projects',
    expanded: true,
  })
  expect(toggle).toHaveAttribute('aria-controls')
  await user.click(toggle)
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByRole('link', { name: 'General' })).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Other' })).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'General' })).toBeVisible()
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onReady?.(),
  )
  await user.click(screen.getByRole('button', { name: 'Refresh channels' }))
  expect(screen.getByRole('button', { name: 'Projects' })).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  toggle.focus()
  await user.keyboard('{Enter}')
  expect(screen.getByRole('link', { name: 'General' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await user.keyboard(' ')
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await user.click(screen.getByRole('button', { name: 'Open another channel' }))
  expect(screen.getByRole('link', { name: 'Other' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  expect(
    screen.queryByRole('link', { name: 'General' }),
  ).not.toBeInTheDocument()
  view.unmount()
  mount()
  expect(
    await screen.findByRole('button', { name: 'Projects', expanded: true }),
  ).toBeVisible()
})

it('remembers category disclosures separately for each workspace across navigation', async () => {
  api((path) => {
    if (path === '/workspaces')
      return reply([
        channelWorkspaceFixture,
        { ...channelWorkspaceFixture, id: 'other', name: 'Other team' },
      ])
    const workspaceId =
      path === base
        ? 'team'
        : path === '/workspaces/other/channels'
          ? 'other'
          : null
    if (workspaceId)
      return reply([
        {
          ...channelFixtures[0],
          workspace_id: workspaceId,
          category: 'Projects',
        },
        {
          ...channelFixtures[0],
          workspace_id: workspaceId,
          id: 'peer',
          name: 'Peer',
          category: 'Projects',
        },
        {
          ...channelFixtures[0],
          workspace_id: workspaceId,
          id: 'loose',
          name: 'Loose',
        },
      ])
  })
  const user = userEvent.setup()
  async function switchWorkspace(name: string) {
    await user.click(screen.getByRole('button', { name: /^Switch workspace:/ }))
    const dialog = screen.getByRole('dialog', { name: 'Switch workspace' })
    await user.click(
      await within(dialog).findByRole('link', { name: new RegExp('^' + name) }),
    )
  }
  mount()
  await user.click(await screen.findByRole('button', { name: 'Projects' }))
  await user.click(screen.getByRole('button', { name: 'Uncategorized' }))
  await switchWorkspace('Other team')
  expect(
    await screen.findByRole('button', { name: 'Projects', expanded: true }),
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Uncategorized', expanded: true }),
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Uncategorized' }))
  await switchWorkspace('Project team')
  expect(
    await screen.findByRole('button', { name: 'Projects', expanded: false }),
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Uncategorized', expanded: false }),
  ).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Peer' })).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Uncategorized' }))
  await switchWorkspace('Other team')
  expect(
    await screen.findByRole('button', { name: 'Projects', expanded: true }),
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Uncategorized', expanded: false }),
  ).toBeVisible()
  await user.click(screen.getByRole('link', { name: 'All workspaces' }))
  await screen.findByRole('heading', { name: 'Your workspaces' })
  await user.click(screen.getByRole('link', { name: /^Project team/ }))
  expect(
    await screen.findByRole('button', { name: 'Projects', expanded: false }),
  ).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Uncategorized', expanded: true }),
  ).toBeVisible()
})

it('organizes a channel atomically and refreshes its category without navigating away', async () => {
  let channel = {
    ...channelFixtures[0],
    category: null as string | null,
    sort: 0,
  }
  const fetch = api((path, init) => {
    if (path === `${base}/general/organization` && init?.method === 'PATCH') {
      channel = { ...channel, ...JSON.parse(String(init.body)) }
      return reply(channel)
    }
    if (path === base) return reply([channel])
  })
  const user = userEvent.setup()
  mount()
  await user.click(await organizationAction(user))
  const dialog = screen.getByRole('dialog', { name: 'Organize channel' })
  await user.type(within(dialog).getByLabelText('Category'), '  Projects  ')
  await user.clear(within(dialog).getByLabelText('Sort order'))
  await user.type(within(dialog).getByLabelText('Sort order'), '7')
  await user.click(
    within(dialog).getByRole('button', { name: 'Save organization' }),
  )
  expect(
    await screen.findByRole('button', { name: 'Projects', expanded: true }),
  ).toBeVisible()
  expect(fetch).toHaveBeenCalledWith(
    `${base}/general/organization`,
    expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ category: 'Projects', sort: 7 }),
    }),
  )
  expect(screen.getByLabelText('Current route')).toHaveTextContent(
    '/channels/general',
  )
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('closes organization controls after permission loss and keeps rejected data unchanged', async () => {
  let rejected = false
  api((path, init) => {
    if (path.endsWith('/organization') && init?.method === 'PATCH') {
      rejected = true
      return reply({}, 403)
    }
    if (path === base)
      return reply([
        {
          ...channelFixtures[0],
          category: 'Original',
          sort: 0,
          can_manage: !rejected,
        },
      ])
  })
  const user = userEvent.setup()
  mount()
  await user.click(await organizationAction(user))
  await user.clear(screen.getByLabelText('Category'))
  await user.type(screen.getByLabelText('Category'), 'Changed')
  await user.click(screen.getByRole('button', { name: 'Save organization' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'permissions changed',
  )
  expect(screen.getByRole('button', { name: 'Original' })).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Changed' }),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Organize channel' }),
  ).not.toBeInTheDocument()
})

it.each(['workspace', 'channel', 'session'])(
  'ignores a late organization response after changing %s',
  async (change) => {
    let finish!: (response: Response) => void
    let expired = false
    const delayed = new Promise<Response>((resolve) => {
      finish = resolve
    })
    const other = {
      ...channelFixtures[0],
      id: 'other-channel',
      name: 'Other channel',
      category: 'Projects',
      sort: 1,
    }
    let writeSignal: AbortSignal | undefined
    api((path, init) => {
      if (path.endsWith('/organization')) {
        writeSignal = init?.signal as AbortSignal
        return delayed
      }
      if (path === '/workspaces')
        return reply([
          channelWorkspaceFixture,
          { ...channelWorkspaceFixture, id: 'other', name: 'Other team' },
        ])
      if (path === '/workspaces/other/channels') return reply([])
      if (path === base)
        return expired ? reply({}, 401) : reply([...channelFixtures, other])
    })
    const user = userEvent.setup()
    mount()
    await user.click(await organizationAction(user))
    await user.type(screen.getByLabelText('Category'), 'Late category')
    await user.click(screen.getByRole('button', { name: 'Save organization' }))
    if (change === 'workspace')
      await user.click(
        screen.getByRole('button', { name: 'Open another workspace' }),
      )
    else if (change === 'channel') {
      await user.click(screen.getByRole('link', { name: 'Other channel' }))
      await user.click(await organizationAction(user))
    } else {
      expired = true
      act(() =>
        sockets.options
          .filter((options) => options.onReady)
          .at(-1)
          ?.onState?.('closed'),
      )
      await screen.findByRole('link', { name: 'Sign in' })
    }
    await waitFor(() => expect(writeSignal?.aborted).toBe(true))
    await act(async () =>
      finish(
        reply({ ...channelFixtures[0], category: 'Late category', sort: 0 }),
      ),
    )
    expect(
      screen.queryByRole('button', { name: 'Late category' }),
    ).not.toBeInTheDocument()
    if (change === 'channel') {
      expect(
        screen.getByRole('dialog', { name: 'Organize channel' }),
      ).toBeVisible()
      expect(screen.getByLabelText('Category')).toHaveValue('Projects')
    } else expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  },
)

it('retains organization input on validation failure and reconciles an uncertain write before retry', async () => {
  let uncertain = false
  let invalid = true
  const fetch = api((path, init) => {
    if (path.endsWith('/organization') && init?.method === 'PATCH') {
      if (invalid) return reply({}, 422)
      uncertain = true
      return Promise.reject(new Error('Lost response'))
    }
    if (path === base && uncertain)
      return reply([
        { ...channelFixtures[0], category: 'Saved elsewhere', sort: 2 },
      ])
  })
  const user = userEvent.setup()
  mount()
  await user.click(await organizationAction(user))
  await user.type(screen.getByLabelText('Category'), 'Saved elsewhere')
  await user.click(screen.getByRole('button', { name: 'Save organization' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('whole sort order')
  expect(screen.getByLabelText('Category')).toHaveValue('Saved elsewhere')
  invalid = false
  await user.click(screen.getByRole('button', { name: 'Save organization' }))
  expect(
    await screen.findByRole('button', { name: 'Saved elsewhere' }),
  ).toBeVisible()
  expect(screen.getByRole('alert')).toHaveTextContent('could not confirm')
  expect(
    fetch.mock.calls.filter(([, init]) => init?.method === 'PATCH'),
  ).toHaveLength(2)
})

it('refreshes category changes and archived groups without reopening collapsed groups, and resets in another workspace', async () => {
  let category = 'Projects'
  let archived = false
  api((path) => {
    if (path === '/workspaces')
      return reply([
        channelWorkspaceFixture,
        { ...channelWorkspaceFixture, id: 'other', name: 'Other team' },
      ])
    if (path === base)
      return reply(
        archived ? [] : [{ ...channelFixtures[0], category, sort: 0 }],
      )
    if (path === '/workspaces/other/channels')
      return reply([
        {
          ...channelFixtures[0],
          workspace_id: 'other',
          category: 'Projects',
          sort: 0,
        },
      ])
  })
  const user = userEvent.setup()
  mount()
  await user.click(await screen.findByRole('button', { name: 'Projects' }))
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onEvent?.({
        type: 'channel.list_changed',
        payload: { workspace_id: 'team' },
      }),
  )
  expect(screen.getByRole('button', { name: 'Projects' })).toHaveAttribute(
    'aria-expanded',
    'false',
  )
  category = 'Updated'
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onReady?.(),
  )
  expect(
    await screen.findByRole('button', { name: 'Updated', expanded: true }),
  ).toBeVisible()
  archived = true
  act(() =>
    sockets.options
      .filter((options) => options.onReady)
      .at(-1)
      ?.onReady?.(),
  )
  expect(await screen.findByText('No channels yet.')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Updated' }),
  ).not.toBeInTheDocument()
  await user.click(
    screen.getByRole('button', { name: 'Open another workspace' }),
  )
  expect(
    await screen.findByRole('button', { name: 'Projects', expanded: true }),
  ).toBeVisible()
})

it('shows and edits a topic through the channel header menu', async () => {
  const user = userEvent.setup()
  let topic: string | null = null
  const fetch = api((path, init) => {
    if (path === base) return reply([{ ...channelFixtures[0], topic }])
    if (path === `${base}/general/topic` && init?.method === 'PATCH') {
      topic = JSON.parse(init.body as string).topic as string | null
      return reply({ ...channelFixtures[0], topic })
    }
  })
  mount()
  expect(await screen.findByText('No topic yet.')).toBeVisible()
  const trigger = screen.getByRole('button', { name: 'Channel actions' })
  await user.click(trigger)
  await user.click(screen.getByRole('menuitem', { name: 'Edit topic' }))
  const dialog = screen.getByRole('dialog', { name: 'Edit topic' })
  await user.type(
    within(dialog).getByRole('textbox', { name: 'Channel topic' }),
    '  Kế hoạch 🚀  ',
  )
  await user.click(within(dialog).getByRole('button', { name: 'Save topic' }))
  expect(await screen.findByText('Kế hoạch 🚀')).toBeVisible()
  expect(fetch).toHaveBeenCalledWith(
    `${base}/general/topic`,
    expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ topic: 'Kế hoạch 🚀' }),
    }),
  )
  expect(screen.getByRole('heading', { name: 'General' })).toBeVisible()
  expect(trigger).toHaveFocus()
})

it('ignores a late topic response after switching channels', async () => {
  const user = userEvent.setup()
  let finish: (response: Response) => void = () => {}
  let signal: AbortSignal | undefined
  api((path, init) => {
    if (path === base)
      return reply([
        channelFixtures[0],
        {
          ...channelFixtures[0],
          id: 'other',
          name: 'Other',
          topic: 'Other topic',
        },
      ])
    if (path.endsWith('/topic')) {
      signal = init?.signal as AbortSignal
      return new Promise((resolve) => {
        finish = resolve
      })
    }
  })
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Channel actions' }),
  )
  await user.click(screen.getByRole('menuitem', { name: 'Edit topic' }))
  await user.type(
    screen.getByRole('textbox', { name: 'Channel topic' }),
    'Late topic',
  )
  await user.click(screen.getByRole('button', { name: 'Save topic' }))
  await user.click(screen.getByRole('button', { name: 'Open another channel' }))
  expect(signal?.aborted).toBe(true)
  expect(await screen.findByText('Other topic')).toBeVisible()
  await act(async () =>
    finish(reply({ ...channelFixtures[0], topic: 'Late topic' })),
  )
  expect(screen.queryByText('Late topic')).not.toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Channel actions' })).toBeEnabled()
})

it('shows only the selected channel tasks after switching channels', async () => {
  const user = userEvent.setup()
  api((path) => {
    if (path === base)
      return reply([
        channelFixtures[0],
        { ...channelFixtures[0], id: 'other', name: 'Other' },
      ])
    if (path === `${base}/general/tasks`)
      return reply([
        {
          id: 'task-1',
          workspace_id: 'team',
          channel_id: 'general',
          title: 'General launch checklist',
          description: 'Only for General',
          status: 'todo',
          assignee_id: null,
          assignee_name: null,
          created_by: 'user-1',
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
        },
      ])
    if (path === `${base}/other/tasks`) return reply({}, 500)
  })
  mount()
  expect(await screen.findByText('General launch checklist')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Open another channel' }))
  expect(
    await screen.findByText('Task request failed. Please try again.'),
  ).toBeVisible()
  expect(screen.queryByText('General launch checklist')).not.toBeInTheDocument()
  expect(screen.queryByText('Only for General')).not.toBeInTheDocument()
})

it.each([401, 403, 404])(
  'clears the Members dialog when its request loses access (%s)',
  async (status) => {
    const user = userEvent.setup()
    api((path) => (path.endsWith('/members') ? reply({}, status) : undefined))
    mount()
    await user.click(
      await screen.findByRole('button', { name: 'Channel actions' }),
    )
    await user.click(screen.getByRole('menuitem', { name: 'Members' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      status === 401 ? 'Sign in' : 'permissions changed',
    )
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    if (status === 401)
      expect(
        screen.queryByRole('heading', { name: 'General' }),
      ).not.toBeInTheDocument()
  },
)

it('opens the channel member list separately from workspace members', async () => {
  const user = userEvent.setup()
  api((path) =>
    path === `${base}/general/members`
      ? reply({
          channel: { id: 'general', name: 'General', visibility: 'public' },
          current_user_id: 'ada',
          members: [
            {
              user_id: 'ada',
              display_name: 'Ada Lovelace',
              role: 'owner',
              avatar_url: null,
              joined_at: '2026-10-19T00:00:00Z',
            },
          ],
        })
      : undefined,
  )
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Channel actions' }),
  )
  await user.click(screen.getByRole('menuitem', { name: 'Members' }))
  const dialog = screen.getByRole('dialog', { name: 'Channel members' })
  expect(await within(dialog).findByText('Ada Lovelace')).toBeVisible()
  expect(within(dialog).getByText(/Joined/)).toBeVisible()
  await user.click(within(dialog).getByRole('button', { name: 'Close' }))
  expect(screen.getByRole('button', { name: 'Channel actions' })).toHaveFocus()
  expect(screen.getByRole('link', { name: 'View members' })).toHaveAttribute(
    'href',
    '/app/workspaces/team/members',
  )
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
      body: JSON.stringify({
        name: 'Planning',
        visibility: 'public',
        type: 'text',
      }),
    }),
  )
  expect(screen.getByLabelText('Current route')).toHaveTextContent(
    '/app/workspaces/team/channels/planning',
  )
})

it.each(['owner', 'admin'])(
  'creates an announcement through the existing dialog and API as %s',
  async (role) => {
    let created = false
    const channel = {
      ...channelFixtures[0],
      id: 'news',
      name: 'Team news',
      type: 'announcement',
    }
    const fetch = api((path, init) => {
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
    await user.type(
      within(dialog).getByRole('textbox', { name: 'Channel name' }),
      'Team news',
    )
    await user.click(
      within(dialog).getByRole('radio', { name: 'Announcement' }),
    )
    await user.click(within(dialog).getByRole('button', { name: 'Create' }))
    expect(
      await screen.findByRole('heading', { name: 'Team news' }),
    ).toBeVisible()
    expect(fetch).toHaveBeenCalledWith(
      base,
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          name: 'Team news',
          visibility: 'public',
          type: 'announcement',
        }),
      }),
    )
    expect(
      screen.getByRole('link', { name: 'Team news Announcement' }),
    ).toBeVisible()
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Message' })).toBeEnabled(),
    )
  },
)

it('does not offer announcement creation to a workspace member', async () => {
  api((path) =>
    path === '/workspaces'
      ? reply([{ ...channelWorkspaceFixture, role: 'member' }])
      : undefined,
  )
  const user = userEvent.setup()
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Create channel' }),
  )
  expect(screen.getByRole('radio', { name: 'Announcement' })).toBeDisabled()
  expect(screen.getByRole('radio', { name: 'Text' })).toBeChecked()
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
    await screen.findByRole('button', { name: 'Channel actions' }),
  )
  await user.click(screen.getByRole('menuitem', { name: 'Rename channel' }))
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
  const trigger = await screen.findByRole('button', { name: 'Channel actions' })
  await user.click(trigger)
  await user.click(screen.getByRole('menuitem', { name: 'Archive channel' }))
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
  await user.click(screen.getByRole('menuitem', { name: 'Archive channel' }))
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

it('clears a topic without changing the channel name and renders topic text literally', async () => {
  const user = userEvent.setup()
  let topic: string | null = '<b>Release planning</b>'
  api((path, init) => {
    if (path === base) return reply([{ ...channelFixtures[0], topic }])
    if (path === `${base}/general/topic`) {
      topic = JSON.parse(String(init?.body)).topic
      return reply({ ...channelFixtures[0], topic })
    }
  })
  mount()
  expect(await screen.findByText('<b>Release planning</b>')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Channel actions' }))
  await user.click(screen.getByRole('menuitem', { name: 'Edit topic' }))
  const dialog = screen.getByRole('dialog', { name: 'Edit topic' })
  await user.clear(
    within(dialog).getByRole('textbox', { name: 'Channel topic' }),
  )
  await user.click(within(dialog).getByRole('button', { name: 'Save topic' }))
  expect(await screen.findByText('No topic yet.')).toBeVisible()
  expect(topic).toBeNull()
  expect(screen.getByRole('heading', { name: 'General' })).toBeVisible()
})

it('validates topic length, preserves a rejected draft and counts Unicode characters', async () => {
  const user = userEvent.setup()
  const fetch = api((path) =>
    path.endsWith('/topic')
      ? reply({ detail: 'invalid topic' }, 422)
      : undefined,
  )
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Channel actions' }),
  )
  await user.click(screen.getByRole('menuitem', { name: 'Edit topic' }))
  const dialog = screen.getByRole('dialog', { name: 'Edit topic' })
  const input = within(dialog).getByRole('textbox', { name: 'Channel topic' })
  await user.click(input)
  await user.paste('x'.repeat(251))
  await user.click(within(dialog).getByRole('button', { name: 'Save topic' }))
  expect(within(dialog).getByRole('alert')).toHaveTextContent('250 characters')
  expect(
    fetch.mock.calls.filter(([path]) => path.endsWith('/topic')),
  ).toHaveLength(0)
  await user.clear(input)
  await user.paste('🚀'.repeat(250))
  await user.click(within(dialog).getByRole('button', { name: 'Save topic' }))
  expect(await within(dialog).findByRole('alert')).toHaveTextContent(
    '250 characters',
  )
  expect(input).toHaveValue('🚀'.repeat(250))
  expect(input).toHaveFocus()
  expect(
    fetch.mock.calls.filter(([path]) => path.endsWith('/topic')),
  ).toHaveLength(1)
})

it('refreshes topic changes on events and reconnect and closes an editor after permission loss', async () => {
  const user = userEvent.setup()
  let topic: string | null = null
  let canManage = true
  api((path) =>
    path === base
      ? reply([{ ...channelFixtures[0], topic, can_manage: canManage }])
      : undefined,
  )
  mount()
  await screen.findByText('No topic yet.')
  topic = 'From another session'
  act(() =>
    sockets.options
      .find((options) => options.onReady)
      ?.onEvent?.({
        type: 'channel.list_changed',
        payload: { workspace_id: 'team' },
      }),
  )
  expect(await screen.findByText(topic)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Channel actions' }))
  await user.click(screen.getByRole('menuitem', { name: 'Edit topic' }))
  canManage = false
  topic = 'Latest topic'
  act(() => sockets.options.find((options) => options.onReady)?.onReady?.())
  expect(await screen.findByText(topic)).toBeVisible()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Channel actions' }))
  expect(
    screen.queryByRole('menuitem', { name: 'Edit topic' }),
  ).not.toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: 'Members' })).toBeVisible()
})

it('reports a saved topic when refresh fails', async () => {
  const user = userEvent.setup()
  let saved = false
  api((path) => {
    if (path.endsWith('/topic')) {
      saved = true
      return reply({ ...channelFixtures[0], topic: 'Saved' })
    }
    if (path === base && saved) return reply({}, 500)
  })
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Channel actions' }),
  )
  await user.click(screen.getByRole('menuitem', { name: 'Edit topic' }))
  await user.type(
    screen.getByRole('textbox', { name: 'Channel topic' }),
    'Saved',
  )
  await user.click(screen.getByRole('button', { name: 'Save topic' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Your change was saved',
  )
})

it.each([403, 404, 409])(
  'reconciles a rejected topic update (%s) without a duplicate-name error',
  async (status) => {
    const user = userEvent.setup()
    api((path) =>
      path.endsWith('/topic')
        ? reply({ detail: 'Channel is archived.' }, status)
        : undefined,
    )
    mount()
    await user.click(
      await screen.findByRole('button', { name: 'Channel actions' }),
    )
    await user.click(screen.getByRole('menuitem', { name: 'Edit topic' }))
    await user.click(screen.getByRole('button', { name: 'Save topic' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'permissions changed',
    )
    expect(screen.queryByText(/name is already in use/)).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  },
)

it('prevents repeated topic submissions and reconciles an uncertain write', async () => {
  const user = userEvent.setup()
  let rejectWrite: () => void = () => {}
  const fetch = api((path) =>
    path.endsWith('/topic')
      ? new Promise((_resolve, reject) => {
          rejectWrite = () => reject(new TypeError('offline'))
        })
      : undefined,
  )
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Channel actions' }),
  )
  await user.click(screen.getByRole('menuitem', { name: 'Edit topic' }))
  await user.dblClick(screen.getByRole('button', { name: 'Save topic' }))
  expect(
    fetch.mock.calls.filter(([path]) => path.endsWith('/topic')),
  ).toHaveLength(1)
  expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
  await act(async () => rejectWrite())
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'could not confirm the change',
  )
})

it('loads Members through retry, handles an empty list and ignores a response after closing', async () => {
  const user = userEvent.setup()
  let calls = 0
  let finish: (response: Response) => void = () => {}
  let signal: AbortSignal | undefined
  api((path, init) => {
    if (path !== `${base}/general/members`) return
    calls += 1
    if (calls === 1) return reply({}, 500)
    signal = init?.signal as AbortSignal
    if (calls === 2)
      return reply({
        channel: { id: 'general', name: 'General', visibility: 'public' },
        current_user_id: 'ada',
        members: [],
      })
    return new Promise((resolve) => {
      finish = resolve
    })
  })
  mount()
  const openMembers = async () => {
    await user.click(
      await screen.findByRole('button', { name: 'Channel actions' }),
    )
    await user.click(screen.getByRole('menuitem', { name: 'Members' }))
  }
  await openMembers()
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'could not load channel members',
  )
  await user.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('No members yet.')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Close' }))
  await openMembers()
  expect(screen.getByRole('status', { name: '' })).toHaveTextContent(
    'Loading members',
  )
  await user.click(screen.getByRole('button', { name: 'Close' }))
  expect(signal?.aborted).toBe(true)
  await act(async () =>
    finish(
      reply({
        channel: { id: 'general', name: 'General', visibility: 'public' },
        current_user_id: 'ada',
        members: [
          {
            user_id: 'private',
            display_name: 'Late private name',
            joined_at: '2026-10-19T00:00:00Z',
          },
        ],
      }),
    ),
  )
  expect(screen.queryByText('Late private name')).not.toBeInTheDocument()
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
  await userEvent.click(screen.getByRole('button', { name: 'Channel actions' }))
  expect(
    screen.queryByRole('menuitem', { name: 'Rename channel' }),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('menuitem', { name: 'Archive channel' }),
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
          type: 'text',
        }),
      }),
    )
    await user.click(screen.getByRole('button', { name: 'Channel actions' }))
    if (canManage)
      expect(
        screen.getByRole('menuitem', { name: 'Rename channel' }),
      ).toBeVisible()
    else {
      expect(
        screen.queryByRole('menuitem', { name: 'Rename channel' }),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('menuitem', { name: 'Archive channel' }),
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
    await screen.findByRole('button', { name: 'Channel actions' }),
  )
  await user.click(screen.getByRole('menuitem', { name: 'Rename channel' }))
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

it('lets a workspace member join a public channel before reading or sending', async () => {
  const user = userEvent.setup()
  let joined = false
  const fetch = api((path, init) => {
    if (path === base)
      return reply([
        { ...channelFixtures[0], is_member: joined, can_post: joined },
      ])
    if (path === `${base}/general/join` && init?.method === 'POST') {
      joined = true
      return reply(
        {
          user_id: 'grace',
          display_name: 'Grace',
          joined_at: '2026-11-02T00:00:00Z',
        },
        201,
      )
    }
  })
  mount()
  expect(
    await screen.findByText('Join #General to read and send messages.'),
  ).toBeVisible()
  expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull()
  expect(
    fetch.mock.calls.some(([path]) => String(path).endsWith('/messages')),
  ).toBe(false)
  await user.click(screen.getByRole('button', { name: 'Join channel' }))
  expect(await screen.findByRole('textbox', { name: 'Message' })).toBeEnabled()
  expect(screen.queryByRole('button', { name: 'Join channel' })).toBeNull()
  expect(
    fetch.mock.calls.filter(([path]) => path === `${base}/general/join`),
  ).toHaveLength(1)
})

it('keeps the join prompt with feedback when joining fails', async () => {
  const user = userEvent.setup()
  api((path, init) => {
    if (path === base)
      return reply([
        { ...channelFixtures[0], is_member: false, can_post: false },
      ])
    if (path === `${base}/general/join` && init?.method === 'POST')
      return reply({ detail: 'offline' }, 503)
  })
  mount()
  await user.click(await screen.findByRole('button', { name: 'Join channel' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'We could not join this channel. Please try again.',
  )
  expect(screen.getByRole('button', { name: 'Join channel' })).toBeEnabled()
})

it('treats an already joined channel as joined and refreshes the list', async () => {
  const user = userEvent.setup()
  let joined = false
  api((path, init) => {
    if (path === base)
      return reply([
        { ...channelFixtures[0], is_member: joined, can_post: joined },
      ])
    if (path === `${base}/general/join` && init?.method === 'POST') {
      joined = true
      return reply({ detail: 'You are already a channel member.' }, 409)
    }
  })
  mount()
  await user.click(await screen.findByRole('button', { name: 'Join channel' }))
  expect(await screen.findByRole('textbox', { name: 'Message' })).toBeEnabled()
})

it.each(['public', 'private'] as const)(
  'removes a revoked %s membership from the sidebar and shows unavailable',
  async (visibility) => {
    let member = true
    api((path) =>
      path === base
        ? reply(
            visibility === 'private' && !member
              ? []
              : [
                  {
                    ...channelFixtures[0],
                    visibility,
                    is_member: member,
                    can_post: member,
                  },
                ],
          )
        : undefined,
    )
    mount()
    expect(
      await screen.findByRole('textbox', { name: 'Message' }),
    ).toBeVisible()
    member = false
    act(() =>
      sockets.options
        .find((options) => options.onReady)!
        .onEvent?.({
          type: 'channel.list_changed',
          payload: { workspace_id: 'team' },
        }),
    )
    expect(
      await screen.findByRole('heading', { name: 'Channel unavailable' }),
    ).toBeVisible()
    expect(
      within(screen.getByRole('navigation', { name: 'Channels' })).queryByRole(
        'link',
        { name: /General/ },
      ),
    ).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull()
  },
)

it('browses public channels outside the joined-channel sidebar', async () => {
  const user = userEvent.setup()
  api((path) =>
    path === base
      ? reply([{ ...channelFixtures[0], is_member: false, can_post: false }])
      : undefined,
  )
  mount('/app/workspaces/team/channels')
  await user.click(
    await screen.findByRole('button', { name: 'Browse public channels' }),
  )
  expect(
    within(screen.getByRole('navigation', { name: 'Channels' })).queryByRole(
      'link',
      { name: 'General' },
    ),
  ).toBeNull()
  await user.click(
    within(
      screen.getByRole('region', { name: 'Browse public channels' }),
    ).getByRole('link', { name: 'General' }),
  )
  expect(
    await screen.findByRole('button', { name: 'Join channel' }),
  ).toBeVisible()
})
