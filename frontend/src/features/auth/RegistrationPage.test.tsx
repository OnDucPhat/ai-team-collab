import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RegistrationPage } from './RegistrationPage'

const fetchMock = vi.fn<typeof fetch>()
const account = {
  id: '9e4b9d92-12ae-4013-884d-a88fbad1b120',
  email: 'ada@example.com',
  display_name: 'Ada',
  created_at: '2026-09-29T00:00:00Z',
}

const response = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

function setup() {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <RegistrationPage />
    </MemoryRouter>,
  )
  return {
    user,
    name: screen.getByRole('textbox', { name: 'Display name' }),
    email: screen.getByRole('textbox', { name: 'Email address' }),
    password: screen.getByLabelText('Password', { exact: true }),
    submit: screen.getByRole('button', { name: 'Create account' }),
  }
}

async function fillForm() {
  const form = setup()
  await form.user.type(form.name, '  Ada  ')
  await form.user.type(form.email, 'Ada@example.com')
  await form.user.type(form.password, '  secret1 ')
  return form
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

describe('RegistrationPage', () => {
  it('provides labelled fields, password guidance and a link home', () => {
    const form = setup()
    expect(
      screen.getByRole('heading', { level: 1, name: 'Create your account' }),
    ).toBeVisible()
    expect(form.name).toHaveAttribute('autocomplete', 'nickname')
    expect(form.email).toHaveAttribute('autocomplete', 'email')
    expect(form.password).toHaveAttribute('autocomplete', 'new-password')
    expect(form.password).toHaveAccessibleDescription(
      /8 characters.*letter.*number.*72/i,
    )
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute(
      'href',
      '/',
    )
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
      'href',
      '/login',
    )
  })

  it('submits normalized values and replaces the form with confirmation from the API', async () => {
    fetchMock.mockResolvedValue(response(201, account))
    const form = await fillForm()
    await form.user.click(form.submit)

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'Ada@example.com',
        password: '  secret1 ',
        display_name: 'Ada',
      }),
    })
    const confirmation = await screen.findByRole('heading', {
      name: 'Your account is ready',
    })
    expect(confirmation).toHaveFocus()
    expect(screen.getByText(account.email)).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Create account' }),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByLabelText('Password', { exact: true }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute(
      'href',
      '/',
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('uses the configured API base URL', async () => {
    vi.stubEnv('VITE_API_BASE_URL', 'https://api.example.com')
    fetchMock.mockResolvedValue(response(201, account))
    const form = await fillForm()
    await form.user.click(form.submit)
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.example.com/auth/register',
      expect.any(Object),
    )
  })

  it('shows malformed input and weak-password errors without calling the API', async () => {
    const form = setup()
    await form.user.type(form.name, '   ')
    await form.user.type(form.email, 'ada@localhost')
    await form.user.type(form.password, 'abcdefgh')
    await form.user.click(form.submit)

    expect(fetchMock).not.toHaveBeenCalled()
    // The focused field reads its error, so a live alert would announce it twice.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(form.name).toHaveAccessibleDescription(
      'Use between 1 and 100 characters for your display name.',
    )
    expect(form.email).toHaveAccessibleDescription(
      'Enter a valid email address.',
    )
    expect(form.password).toHaveAccessibleDescription(
      /Include at least one letter and one digit\./,
    )
    for (const input of [form.name, form.email, form.password]) {
      expect(input).toHaveAttribute('aria-invalid', 'true')
    }
    expect(form.name).toHaveFocus()
  })

  it('allows Unicode email and code-point limits through browser validation', async () => {
    fetchMock.mockResolvedValue(response(201, account))
    const form = setup()
    await form.user.type(form.name, '😀'.repeat(100))
    await form.user.type(form.email, 'nguyễn@vídụ.vn')
    await form.user.type(form.password, 'ậbcdefg١')
    await form.user.click(form.submit)
    expect(
      await screen.findByRole('heading', { name: 'Your account is ready' }),
    ).toBeVisible()
    expect(
      JSON.parse(fetchMock.mock.calls[0][1]!.body as string).display_name,
    ).toBe('😀'.repeat(100))
  })

  it('disables repeat submission while the request is pending', async () => {
    let resolveRequest!: (value: Response) => void
    fetchMock.mockReturnValue(
      new Promise((resolve) => {
        resolveRequest = resolve
      }),
    )
    const form = await fillForm()
    await form.user.dblClick(form.submit)
    expect(
      screen.getByRole('button', { name: 'Creating account…' }),
    ).toBeDisabled()
    expect(form.email).toHaveAttribute('readonly')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolveRequest(response(201, account))
    })
    expect(
      await screen.findByRole('heading', { name: 'Your account is ready' }),
    ).toBeVisible()
  })

  it('places a 409 below the email field and allows correction and retry', async () => {
    const detail = 'An account with this email already exists.'
    fetchMock.mockResolvedValueOnce(response(409, { detail }))
    const form = await fillForm()
    await form.user.click(form.submit)
    await waitFor(() => expect(form.email).toHaveAccessibleDescription(detail))
    expect(form.email).toHaveFocus()
    expect(form.email).toHaveAttribute('aria-invalid', 'true')
    expect(form.password).not.toHaveAttribute('aria-invalid', 'true')
    expect(form.submit).toBeEnabled()
    await form.user.clear(form.email)
    await form.user.type(form.email, 'other@example.com')
    expect(screen.queryByText(detail)).not.toBeInTheDocument()
    fetchMock.mockResolvedValueOnce(
      response(201, { ...account, email: 'other@example.com' }),
    )
    await form.user.click(form.submit)
    expect(await screen.findByText('other@example.com')).toBeVisible()
  })

  it('shows its own message for each field a 422 names, never the API text', async () => {
    const apiMessages = [
      'value is not a valid email address: The part after the @-sign is not valid. It should have a period.',
      'Value error, Password must contain at least one letter and one digit',
      'String should have at least 1 character',
      'A second email error',
    ]
    fetchMock.mockResolvedValue(
      response(422, {
        detail: [
          { loc: ['body', 'email'], msg: apiMessages[0], type: 'value_error' },
          {
            loc: ['body', 'password'],
            msg: apiMessages[1],
            type: 'value_error',
          },
          {
            loc: ['body', 'display_name'],
            msg: apiMessages[2],
            type: 'string_too_short',
          },
          { loc: ['body', 'email'], msg: apiMessages[3], type: 'value_error' },
        ],
      }),
    )
    const form = await fillForm()
    await form.user.click(form.submit)
    await waitFor(() =>
      expect(form.email).toHaveAccessibleDescription(
        'Enter a valid email address.',
      ),
    )
    expect(form.password).toHaveAccessibleDescription(
      /Choose a password that meets these rules\./,
    )
    expect(form.name).toHaveAccessibleDescription(
      'Use between 1 and 100 characters for your display name.',
    )
    expect(form.name).toHaveFocus()
    for (const message of apiMessages) {
      expect(screen.queryByText(message)).not.toBeInTheDocument()
    }
  })

  it.each([
    [500, { detail: 'Internal server error' }],
    [422, { detail: [{ loc: ['body'], msg: 'Invalid request' }] }],
    [422, { detail: [{ loc: ['body', 'unexpected'], msg: 'Unknown field' }] }],
    [422, { detail: [] }],
    [201, {}],
    [200, account],
  ])(
    'shows a recoverable form error for an unexpected response (%s)',
    async (status, body) => {
      fetchMock.mockResolvedValue(response(status as number, body))
      const form = await fillForm()
      await form.user.click(form.submit)
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent(
        "We couldn't create your account. Please try again.",
      )
      expect(alert).toHaveFocus()
      expect(form.submit).toBeEnabled()
      expect(form.email).toHaveValue('Ada@example.com')
    },
  )

  it('handles a non-JSON response from an unavailable proxy', async () => {
    fetchMock.mockResolvedValue(
      new Response('<html>Unavailable</html>', { status: 502 }),
    )
    const form = await fillForm()
    await form.user.click(form.submit)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      "We couldn't create your account. Please try again.",
    )
    expect(alert).toHaveFocus()
    expect(form.submit).toBeEnabled()
  })

  it('handles network failure and allows retry', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))
    const form = await fillForm()
    await form.user.click(form.submit)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(
      "We couldn't reach the server. Check your connection and try again.",
    )
    expect(alert).toHaveFocus()
    fetchMock.mockResolvedValueOnce(response(201, account))
    await form.user.click(form.submit)
    expect(
      await screen.findByRole('heading', { name: 'Your account is ready' }),
    ).toBeVisible()
  })
})
