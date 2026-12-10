import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from './App'
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })
function Location() {
  return <output aria-label="Current route">{useLocation().pathname}</output>
}
afterEach(() => vi.unstubAllGlobals())
it('keeps sign-out locked until the post-login workspace lookup finishes', async () => {
  let resolve!: (response: Response) => void
  const pending = new Promise<Response>((done) => {
    resolve = done
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      if (path === '/auth/session') return reply({}, 401)
      if (path === '/auth/login')
        return reply({
          id: 'u',
          email: 'ada@example.com',
          display_name: 'Ada',
          created_at: '2026-10-01',
        })
      if (path === '/workspaces/default') return pending
      return reply([])
    }),
  )
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/login']}>
      <App />
      <Location />
    </MemoryRouter>,
  )
  await screen.findByRole('heading', { name: 'Welcome back' })
  await user.type(screen.getByLabelText('Email address'), 'ada@example.com')
  await user.type(
    screen.getByLabelText('Password', { exact: true }),
    'correct horse 1',
  )
  await user.click(
    screen
      .getAllByRole('button', { name: 'Sign in' })
      .find((button) => button.getAttribute('type') === 'submit')!,
  )
  await screen.findByRole('heading', { name: 'Welcome, Ada' })
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeDisabled()
  resolve(reply({ workspace_id: null }))
  await waitFor(() =>
    expect(screen.getByLabelText('Current route')).toHaveTextContent(
      '/app/workspaces',
    ),
  )
})
it.each(['team', null, 'offline'])(
  'routes after login using confirmed default %s',
  async (id) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (path: string) => {
        if (path === '/auth/session') return reply({}, 401)
        if (path === '/auth/login')
          return reply({
            id: 'u',
            email: 'ada@example.com',
            display_name: 'Ada',
            created_at: '2026-10-01',
          })
        if (path === '/workspaces/default') {
          if (id === 'offline') throw new Error('offline')
          return reply({ workspace_id: id })
        }
        if (path.endsWith('/members')) return reply({}, 404)
        return reply([])
      }),
    )
    const user = userEvent.setup()
    render(
      <MemoryRouter initialEntries={['/login']}>
        <App />
        <Location />
      </MemoryRouter>,
    )
    await screen.findByRole('heading', { name: 'Welcome back' })
    await user.type(screen.getByLabelText('Email address'), 'ada@example.com')
    await user.type(
      screen.getByLabelText('Password', { exact: true }),
      'correct horse 1',
    )
    await user.click(
      screen
        .getAllByRole('button', { name: 'Sign in' })
        .find((button) => button.getAttribute('type') === 'submit')!,
    )
    await waitFor(() =>
      expect(screen.getByLabelText('Current route')).toHaveTextContent(
        id === 'team' ? '/app/workspaces/team/channels' : '/app/workspaces',
      ),
    )
  },
)
