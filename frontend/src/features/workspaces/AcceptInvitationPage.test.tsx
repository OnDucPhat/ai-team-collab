import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { AcceptInvitationPage } from './AcceptInvitationPage'

afterEach(() => vi.unstubAllGlobals())

function show(hash = '#token=' + 'a'.repeat(43)) {
  return render(
    <MemoryRouter initialEntries={['/accept-invitation' + hash]}>
      <AcceptInvitationPage />
    </MemoryRouter>,
  )
}

it('accepts only after confirmation and links to workspace members', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(Response.json({ id: 'team', name: 'Design team' }))
  vi.stubGlobal('fetch', fetcher)
  show()
  expect(fetcher).not.toHaveBeenCalled()
  await userEvent.click(
    screen.getByRole('button', { name: 'Accept invitation' }),
  )
  expect(
    await screen.findByRole('link', { name: 'View workspace members' }),
  ).toHaveAttribute('href', '/app/workspaces/team/members')
})

it('requires sign-in without discarding the invitation', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('{}', { status: 401 })),
  )
  show()
  await userEvent.click(
    screen.getByRole('button', { name: 'Accept invitation' }),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(/Sign in/)
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
    'target',
    '_blank',
  )
})

it('refuses malformed invitation links without a request', () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  show('#token=bad')
  expect(screen.getByRole('alert')).toHaveTextContent(/invalid/)
  expect(
    screen.queryByRole('button', { name: 'Accept invitation' }),
  ).not.toBeInTheDocument()
  expect(fetcher).not.toHaveBeenCalled()
})
