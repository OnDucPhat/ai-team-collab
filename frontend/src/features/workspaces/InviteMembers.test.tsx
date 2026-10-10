import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { InviteMembers } from './InviteMembers'

afterEach(() => vi.unstubAllGlobals())

it.each([401, 403, 404])(
  'clears stale access through the parent on %s',
  async (status) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('{}', { status })),
    )
    const onAccessError = vi.fn()
    render(<InviteMembers workspaceId="team" onAccessError={onAccessError} />)
    await userEvent.type(
      screen.getByLabelText('Email address'),
      'guest@example.com',
    )
    await userEvent.click(
      screen.getByRole('button', { name: 'Send invitation' }),
    )
    expect(onAccessError).toHaveBeenCalledWith(status)
  },
)

it('submits an email and explains pending delivery', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response('{}', { status: 202 }))
  vi.stubGlobal('fetch', fetcher)
  render(<InviteMembers workspaceId="team" onAccessError={vi.fn()} />)
  await userEvent.type(
    screen.getByLabelText('Email address'),
    'guest@example.com',
  )
  await userEvent.click(screen.getByRole('button', { name: 'Send invitation' }))
  expect(await screen.findByText(/Invitation queued/)).toBeInTheDocument()
  expect(fetcher).toHaveBeenCalledWith(
    '/workspaces/team/invitations',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ email: 'guest@example.com' }),
    }),
  )
})

it('reports duplicate invitations without claiming delivery', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('{}', { status: 409 })),
  )
  render(<InviteMembers workspaceId="team" onAccessError={vi.fn()} />)
  await userEvent.type(
    screen.getByLabelText('Email address'),
    'guest@example.com',
  )
  await userEvent.click(screen.getByRole('button', { name: 'Send invitation' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    /already a member|pending invitation/,
  )
})

it('allows an explicit resend after a pending-invitation conflict', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response('{}', { status: 409 }))
    .mockResolvedValueOnce(new Response('{}', { status: 202 }))
  vi.stubGlobal('fetch', fetcher)
  render(<InviteMembers workspaceId="team" onAccessError={vi.fn()} />)
  await userEvent.type(
    screen.getByLabelText('Email address'),
    'guest@example.com',
  )
  await userEvent.click(screen.getByRole('button', { name: 'Send invitation' }))
  await userEvent.click(
    await screen.findByRole('button', { name: 'Resend invitation' }),
  )
  expect(await screen.findByText(/Invitation queued/)).toBeInTheDocument()
  expect(fetcher).toHaveBeenLastCalledWith(
    '/workspaces/team/invitations',
    expect.objectContaining({
      body: JSON.stringify({ email: 'guest@example.com', resend: true }),
    }),
  )
})
