import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, it, vi } from 'vitest'
import { App } from '@/app/App'

afterEach(() => {
  vi.unstubAllGlobals()
  sessionStorage.clear()
})

it('requests a reset email and shows a generic confirmation', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('{}', { status: 202 })),
  )
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/forgot-password']}>
      <App />
    </MemoryRouter>,
  )
  await user.type(
    screen.getByRole('textbox', { name: 'Email address' }),
    'ada@example.com',
  )
  await user.click(screen.getByRole('button', { name: 'Send reset link' }))
  expect(
    await screen.findByRole('heading', { name: 'Check your email' }),
  ).toBeVisible()
  expect(screen.getByText(/If an account exists/)).toBeVisible()
})

it('requires matching passwords before submitting and confirms success', async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetcher)
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/reset-password#token=' + 'A'.repeat(43)]}>
      <App />
    </MemoryRouter>,
  )
  await user.type(
    screen.getByLabelText('New password', { exact: true }),
    'new password 2',
  )
  await user.type(
    screen.getByLabelText('Confirm new password'),
    'different password 2',
  )
  await user.click(screen.getByRole('button', { name: 'Reset password' }))
  expect(screen.getByText('Passwords must match.')).toBeVisible()
  expect(fetcher).not.toHaveBeenCalled()
  await user.clear(screen.getByLabelText('Confirm new password'))
  await user.type(
    screen.getByLabelText('Confirm new password'),
    'new password 2',
  )
  await user.click(screen.getByRole('button', { name: 'Reset password' }))
  expect(
    await screen.findByRole('heading', { name: 'Password reset complete' }),
  ).toBeVisible()
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
    'href',
    '/login',
  )
})

it('offers a new link when the token is missing or rejected', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('{}', { status: 400 })),
  )
  render(
    <MemoryRouter initialEntries={['/reset-password']}>
      <App />
    </MemoryRouter>,
  )
  expect(
    await screen.findByRole('heading', { name: 'This reset link is invalid' }),
  ).toBeVisible()
  expect(
    screen.getByRole('link', { name: 'Request a new link' }),
  ).toHaveAttribute('href', '/forgot-password')
})

it('submits the same token after the fragment is cleared and the page opens again', async () => {
  const token = 'A'.repeat(43)
  const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetcher)
  const user = userEvent.setup()
  const first = render(
    <MemoryRouter initialEntries={[`/reset-password#token=${token}`]}>
      <App />
    </MemoryRouter>,
  )
  expect(screen.getByLabelText('New password', { exact: true })).toBeVisible()
  first.unmount()

  render(
    <MemoryRouter initialEntries={['/reset-password']}>
      <App />
    </MemoryRouter>,
  )
  await user.type(
    screen.getByLabelText('New password', { exact: true }),
    'new password 2',
  )
  await user.type(
    screen.getByLabelText('Confirm new password'),
    'new password 2',
  )
  await user.click(screen.getByRole('button', { name: 'Reset password' }))
  expect(fetcher).toHaveBeenCalledWith(
    expect.stringContaining('/auth/reset-password'),
    expect.objectContaining({
      body: JSON.stringify({ token, new_password: 'new password 2' }),
    }),
  )
  expect(sessionStorage.getItem('password-reset-token')).toBeNull()
})

it('keeps the request form available after a network error', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')))
  const user = userEvent.setup()
  render(
    <MemoryRouter initialEntries={['/forgot-password']}>
      <App />
    </MemoryRouter>,
  )
  await user.type(
    screen.getByRole('textbox', { name: 'Email address' }),
    'ada@example.com',
  )
  await user.click(screen.getByRole('button', { name: 'Send reset link' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/connection/)
  expect(screen.getByRole('button', { name: 'Send reset link' })).toBeEnabled()
})
