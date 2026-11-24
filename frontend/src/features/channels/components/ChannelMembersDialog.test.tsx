import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { channelFixtures } from '../channelFixtures'
import { ChannelMembersDialog } from './ChannelMembersDialog'

const ada = {
  user_id: 'ada',
  display_name: 'Ada Lovelace',
  role: 'owner',
  avatar_url: '/photo.png',
  joined_at: '2026-10-19T00:00:00Z',
}
const grace = {
  ...ada,
  user_id: 'grace',
  display_name: 'Grace Hopper',
  role: 'member',
  avatar_url: null,
}
const lin = { ...grace, user_id: 'lin', display_name: 'Lin Chen' }
const candidates = vi.fn(async () => [ada, grace, lin])
let members = [ada, grace]
const changed = vi.fn(async () => {})
const left = vi.fn()
const accessError = vi.fn()
const closed = vi.fn()
const endpoint = '/workspaces/team/channels/general/members'
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })
let handler: (
  path: string,
  init?: RequestInit,
) => Response | Promise<Response> | undefined
beforeEach(() => {
  vi.clearAllMocks()
  members = [ada, grace]
  handler = () => undefined
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      const response = handler(path, init)
      if (response) return response
      if (path === endpoint && !init?.method)
        return reply({
          channel: { id: 'general', name: 'General', visibility: 'public' },
          current_user_id: 'ada',
          members,
        })
      return reply({}, 404)
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())
function mount(manage = true, visibility: 'public' | 'private' = 'public') {
  return render(
    <ChannelMembersDialog
      workspaceId="team"
      channel={{ ...channelFixtures[0], can_manage: manage, visibility }}
      returnFocus={document.createElement('button')}
      onClose={closed}
      onAccessError={accessError}
      loadCandidates={candidates}
      onChanged={changed}
      onLeft={left}
    />,
  )
}

it('shows member avatars and workspace roles; managers never remove themselves', async () => {
  mount()
  expect(await screen.findByText('Ada Lovelace')).toBeVisible()
  expect(screen.getByText('Owner')).toBeVisible()
  expect(screen.getByText('Member')).toBeVisible()
  expect(screen.getByRole('img', { name: 'Ada Lovelace' })).toHaveAttribute(
    'src',
    '/photo.png',
  )
  expect(
    screen.queryByRole('button', { name: 'Remove Ada Lovelace' }),
  ).toBeNull()
  expect(
    screen.getByRole('button', { name: 'Remove Grace Hopper' }),
  ).toBeVisible()
})

it('filters current members and searches and adds with the keyboard', async () => {
  const user = userEvent.setup()
  handler = (path, init) => {
    if (path === endpoint && init?.method === 'POST') {
      expect(JSON.parse(String(init.body))).toEqual({ user_id: 'lin' })
      members = [...members, lin]
      return reply(lin, 201)
    }
  }
  mount()
  const picker = await screen.findByRole('combobox', { name: 'Add member' })
  await user.click(picker)
  expect(screen.queryByRole('option', { name: /Ada/ })).toBeNull()
  expect(screen.queryByRole('option', { name: /Grace/ })).toBeNull()
  await user.type(picker, 'lin')
  await user.keyboard('{ArrowDown}')
  const option = screen.getByRole('option', { name: 'Lin Chen' })
  expect(picker).toHaveAttribute('aria-activedescendant', option.id)
  await user.keyboard('{Enter}')
  expect(await screen.findByText('Member added.')).toBeVisible()
  expect(changed).toHaveBeenCalledOnce()
  expect(screen.getByRole('button', { name: 'Remove Lin Chen' })).toBeVisible()
  await user.click(picker)
  expect(screen.queryByRole('option')).toBeNull()
})

it('requires removal confirmation and lets the user cancel', async () => {
  const user = userEvent.setup()
  handler = (path, init) => {
    if (path === `${endpoint}/grace` && init?.method === 'DELETE') {
      members = [ada]
      return new Response(null, { status: 204 })
    }
  }
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Remove Grace Hopper' }),
  )
  expect(
    screen.getByRole('alertdialog', { name: 'Remove Grace Hopper?' }),
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(
    screen.getByRole('button', { name: 'Remove Grace Hopper' }),
  ).toHaveFocus()
  expect(changed).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Remove Grace Hopper' }))
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Remove member',
    }),
  )
  expect(await screen.findByText('Member removed.')).toBeVisible()
  expect(screen.queryByText('Grace Hopper')).toBeNull()
})

it('hides manager controls from members but allows leaving', async () => {
  const user = userEvent.setup()
  handler = (path, init) =>
    path === `${endpoint}/me` && init?.method === 'DELETE'
      ? new Response(null, { status: 204 })
      : undefined
  mount(false)
  await screen.findByText('Ada Lovelace')
  expect(screen.queryByRole('combobox')).toBeNull()
  expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull()
  expect(candidates).not.toHaveBeenCalled()
  await user.click(screen.getByRole('button', { name: 'Leave channel' }))
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Leave channel',
    }),
  )
  await waitFor(() => expect(left).toHaveBeenCalledOnce())
})

it('warns the channel creator that leaving will delete the private channel', async () => {
  const user = userEvent.setup()
  members = [ada]
  handler = (path, init) =>
    path === `${endpoint}/me` && init?.method === 'DELETE'
      ? new Response(null, { status: 204 })
      : undefined
  mount(true, 'private')
  await user.click(await screen.findByRole('button', { name: 'Leave channel' }))
  const dialog = screen.getByRole('alertdialog')
  expect(dialog).toHaveTextContent(/delete this channel/i)
  expect(
    within(dialog).getByRole('button', { name: 'Delete channel' }),
  ).toBeVisible()
  expect(
    within(dialog).queryByRole('button', { name: 'Leave channel' }),
  ).toBeNull()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(screen.getByRole('button', { name: 'Leave channel' })).toHaveFocus()
})

it('deletes the private channel when the creator confirms leaving', async () => {
  const user = userEvent.setup()
  members = [ada]
  handler = (path, init) =>
    path === `${endpoint}/me` && init?.method === 'DELETE'
      ? new Response(null, { status: 204 })
      : undefined
  mount(true, 'private')
  await user.click(await screen.findByRole('button', { name: 'Leave channel' }))
  await user.click(
    within(screen.getByRole('alertdialog')).getByRole('button', {
      name: 'Delete channel',
    }),
  )
  await waitFor(() => expect(left).toHaveBeenCalledOnce())
})

it('tells the last non-creator private member they cannot leave', async () => {
  const user = userEvent.setup()
  members = [ada]
  // Render with a channel whose creator is someone other than the current user.
  render(
    <ChannelMembersDialog
      workspaceId="team"
      channel={{
        ...channelFixtures[0],
        visibility: 'private',
        created_by: 'other',
      }}
      returnFocus={document.createElement('button')}
      onClose={closed}
      onAccessError={accessError}
      loadCandidates={candidates}
      onChanged={changed}
      onLeft={left}
    />,
  )
  await user.click(await screen.findByRole('button', { name: 'Leave channel' }))
  const dialog = screen.getByRole('alertdialog')
  expect(dialog).toHaveTextContent(
    /last member.*private channel.*cannot leave/i,
  )
  expect(
    within(dialog).queryByRole('button', { name: 'Leave channel' }),
  ).toBeNull()
  expect(within(dialog).getByRole('button', { name: 'Close' })).toBeVisible()
})

it('refreshes permissions on a rejected write without reporting success', async () => {
  const user = userEvent.setup()
  handler = (path, init) =>
    path === `${endpoint}/grace` && init?.method === 'DELETE'
      ? reply({}, 403)
      : undefined
  mount()
  await user.click(
    await screen.findByRole('button', { name: 'Remove Grace Hopper' }),
  )
  await user.click(screen.getByRole('button', { name: 'Remove member' }))
  await waitFor(() => expect(accessError).toHaveBeenCalled())
  expect(screen.queryByText('Member removed.')).toBeNull()
})

it('reconciles an uncertain add before offering another attempt', async () => {
  const user = userEvent.setup()
  handler = (path, init) => {
    if (path === endpoint && init?.method === 'POST') {
      members = [...members, lin]
      return Promise.reject(new TypeError('Connection lost'))
    }
  }
  mount()
  const picker = await screen.findByRole('combobox', { name: 'Add member' })
  await user.click(picker)
  await user.keyboard('{ArrowDown}{Enter}')
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /could not confirm.*refreshed/i,
  )
  expect(
    await screen.findByRole('button', { name: 'Remove Lin Chen' }),
  ).toBeVisible()
  expect(changed).toHaveBeenCalledOnce()
})

it('ignores a late member response after unmount', async () => {
  let finish!: (response: Response) => void
  let signal: AbortSignal | undefined
  handler = (_path, init) => {
    signal = init?.signal as AbortSignal
    return new Promise((resolve) => {
      finish = resolve
    })
  }
  const view = mount()
  await waitFor(() => expect(finish).toBeDefined())
  view.unmount()
  expect(signal?.aborted).toBe(true)
  await act(async () => finish(reply({})))
  expect(accessError).not.toHaveBeenCalled()
})

it('dismisses a pending removal confirmation when management permission is revoked', async () => {
  const user = userEvent.setup()
  const view = mount()
  await user.click(
    await screen.findByRole('button', { name: 'Remove Grace Hopper' }),
  )
  expect(screen.getByRole('alertdialog')).toBeVisible()
  view.rerender(
    <ChannelMembersDialog
      workspaceId="team"
      channel={{ ...channelFixtures[0], can_manage: false }}
      returnFocus={document.createElement('button')}
      onClose={closed}
      onAccessError={accessError}
      loadCandidates={candidates}
      onChanged={changed}
      onLeft={left}
    />,
  )
  expect(screen.queryByRole('alertdialog')).toBeNull()
  expect(screen.queryByRole('combobox')).toBeNull()
})
