import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LoginPage } from './LoginPage'

const fetchMock = vi.fn<typeof fetch>()
const account = {
  id: '9e4b9d92-12ae-4013-884d-a88fbad1b120',
  email: 'ada@example.com',
  display_name: 'Ada Lovelace',
  created_at: '2026-09-29T00:00:00Z',
}

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

function CurrentPath() {
  return <output data-testid="current-path">{useLocation().pathname}</output>
}

async function setup(sessionResponse = jsonResponse(401, {})) {
  fetchMock.mockResolvedValueOnce(sessionResponse)
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/login']}>
      <LoginPage />
      <CurrentPath />
    </MemoryRouter>,
  )
  await screen.findByRole('heading', { name: 'Welcome back' })
  return {
    user,
    email: screen.getByRole('textbox', { name: 'Email address' }),
    password: screen.getByLabelText('Password', { exact: true }),
    submit: within(screen.getByRole('form', { name: 'Sign in' })).getByRole(
      'button',
      { name: 'Sign in' },
    ),
  }
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('VITE_API_BASE_URL', undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('LoginPage', () => {
  it('follows the sign-in wireframe with existing product navigation', async () => {
    const form = await setup()

    expect(
      screen.getByRole('heading', {
        name: 'Better teams build brighter futures.',
      }),
    ).toBeVisible()
    expect(form.email).toHaveAttribute('autocomplete', 'email')
    expect(form.password).toHaveAttribute('autocomplete', 'current-password')
    expect(screen.getByRole('link', { name: '6Agents home' })).toHaveAttribute(
      'href',
      '/',
    )
  })

  it('switches between sign-in and registration inside the same card', async () => {
    const { user } = await setup()

    await user.click(screen.getByRole('button', { name: 'Create account' }))

    expect(
      screen.getByRole('heading', { name: 'Create your account' }),
    ).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Display name' })).toBeVisible()
    expect(screen.getByTestId('current-path')).toHaveTextContent('/login')

    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
    expect(screen.getByTestId('current-path')).toHaveTextContent('/login')
  })

  it('can open the unified card directly in registration mode', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(401, {}))
    render(
      <MemoryRouter>
        <LoginPage initialMode="register" />
      </MemoryRouter>,
    )

    expect(
      await screen.findByRole('heading', { name: 'Create your account' }),
    ).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Display name' })).toBeVisible()
  })

  it('completes registration and returns to sign-in inside the card', async () => {
    const { user } = await setup()
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    fetchMock.mockResolvedValueOnce(jsonResponse(201, account))
    await user.type(
      screen.getByRole('textbox', { name: 'Display name' }),
      'Ada Lovelace',
    )
    await user.type(
      screen.getByRole('textbox', { name: 'Email address' }),
      'ada@example.com',
    )
    await user.type(
      screen.getByLabelText('Password', { exact: true }),
      'correct horse 1',
    )
    await user.click(
      within(screen.getByRole('form', { name: 'Create account' })).getByRole(
        'button',
        { name: 'Create account' },
      ),
    )

    expect(
      await screen.findByRole('heading', { name: 'Your account is ready' }),
    ).toHaveFocus()
    expect(screen.getByText(account.email)).toBeVisible()
    expect(screen.getByTestId('current-path')).toHaveTextContent('/login')

    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(screen.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  })

  it('validates input before sending credentials', async () => {
    const form = await setup()
    await form.user.type(form.email, 'ada@localhost')
    await form.user.click(form.submit)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(form.email).toHaveAccessibleDescription(
      'Enter a valid email address.',
    )
    expect(form.password).toHaveAccessibleDescription('Enter your password.')
    expect(form.email).toHaveFocus()
  })

  it('signs in with an httpOnly-cookie request and shows the restored identity', async () => {
    const form = await setup()
    fetchMock.mockResolvedValueOnce(jsonResponse(200, account))
    await form.user.type(form.email, '  Ada@Example.com  ')
    await form.user.type(form.password, 'correct horse 1')
    await form.user.click(form.submit)

    expect(fetchMock).toHaveBeenLastCalledWith('/auth/login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'Ada@Example.com',
        password: 'correct horse 1',
      }),
    })
    expect(
      await screen.findByRole('heading', { name: 'Welcome, Ada Lovelace' }),
    ).toHaveFocus()
    expect(screen.getByText(account.email)).toBeVisible()
    expect(
      screen.getByRole('link', { name: 'Continue to workspaces' }),
    ).toHaveAttribute('href', '/app/workspaces')
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled()
  })

  it('shows one generic message for rejected credentials and allows retry', async () => {
    const form = await setup()
    fetchMock.mockResolvedValueOnce(
      jsonResponse(401, { detail: 'Incorrect email or password.' }),
    )
    await form.user.type(form.email, 'ada@example.com')
    await form.user.type(form.password, 'wrong password 1')
    await form.user.click(form.submit)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      'The email or password you entered is incorrect.',
    )
    expect(alert).toHaveFocus()
    expect(form.submit).toBeEnabled()
    expect(form.password).toHaveValue('')
  })

  it('restores an existing session after a reload', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, account))
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    )

    expect(
      await screen.findByRole('heading', { name: 'Welcome, Ada Lovelace' }),
    ).toBeVisible()
    expect(fetchMock).toHaveBeenCalledWith('/auth/session', {
      credentials: 'include',
    })
  })

  it('signs out and returns to the login form', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, account))
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <LoginPage />
      </MemoryRouter>,
    )
    expect(
      await screen.findByRole('heading', { name: 'Welcome, Ada Lovelace' }),
    ).toBeVisible()
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))

    await user.click(screen.getByRole('button', { name: 'Sign out' }))

    expect(fetchMock).toHaveBeenLastCalledWith('/auth/logout', {
      method: 'POST',
      credentials: 'include',
    })
    expect(
      await screen.findByRole('heading', { name: 'Welcome back' }),
    ).toBeVisible()
  })

  it('uses the configured API origin and handles a network failure', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.com')
    const form = await setup()
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    await form.user.type(form.email, 'ada@example.com')
    await form.user.type(form.password, 'correct horse 1')
    await form.user.click(form.submit)

    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://api.example.com/auth/login',
      expect.any(Object),
    )
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        "We couldn't reach the server. Check your connection and try again.",
      ),
    )
  })
})
