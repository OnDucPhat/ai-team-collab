import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from './App'

const profile = {
  id: '00000000-0000-0000-0000-000000000001',
  email: 'ada@example.com',
  display_name: 'Ada Lovelace',
  avatar_url: null,
  created_at: '2026-10-03T00:00:00Z',
  updated_at: '2026-10-03T00:00:00Z',
}
const fetchMock = vi.fn()
function response(body: unknown = profile, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}
async function mount() {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <App />
      </MemoryRouter>,
    )
  })
}
async function ready() {
  await mount()
  expect(
    screen.getByRole('heading', { name: 'Your profile' }),
  ).toBeInTheDocument()
  expect(screen.getByLabelText('Display name')).toHaveValue('Ada Lovelace')
}
const user = () => userEvent.setup()
beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(response())
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

// Catches missing route, unsafe editable email, missing credentials or sample data.
it('loads the authenticated profile and readonly email', async () => {
  await ready()
  expect(screen.getByLabelText('Email address')).toHaveValue('ada@example.com')
  expect(screen.getByLabelText('Email address')).toHaveAttribute('readonly')
  expect(fetchMock).toHaveBeenCalledWith(
    '/users/me',
    expect.objectContaining({
      credentials: 'same-origin',
      signal: expect.any(AbortSignal),
    }),
  )
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
})
it('shows loading until the server responds', async () => {
  const pending = deferred<Response>()
  fetchMock.mockReturnValueOnce(pending.promise)
  await mount()
  expect(screen.getByRole('status')).toHaveTextContent('Loading your profile')
  await act(async () => pending.resolve(response()))
  expect(screen.getByLabelText('Display name')).toHaveValue('Ada Lovelace')
})
it('persists a trimmed name and updates saved identity', async () => {
  await ready()
  const u = user()
  await u.clear(screen.getByLabelText('Display name'))
  await u.type(screen.getByLabelText('Display name'), '  Phúc 😀  ')
  fetchMock.mockResolvedValueOnce(
    response({ ...profile, display_name: 'Phúc 😀' }),
  )
  await u.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(fetchMock).toHaveBeenLastCalledWith(
    '/users/me',
    expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ display_name: 'Phúc 😀' }),
      credentials: 'same-origin',
    }),
  )
  await waitFor(() =>
    expect(screen.getByRole('status')).toHaveTextContent('saved'),
  )
  expect(screen.getByLabelText('Display name')).toHaveValue('Phúc 😀')
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
})
it('cancels draft changes without writing the server', async () => {
  await ready()
  const u = user()
  await u.clear(screen.getByLabelText('Display name'))
  await u.type(screen.getByLabelText('Display name'), 'Other')
  await u.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(screen.getByLabelText('Display name')).toHaveValue('Ada Lovelace')
  expect(fetchMock).toHaveBeenCalledTimes(1)
})
it.each(['   ', '😀'.repeat(101), 'Ada\u0000Bad'])(
  'rejects invalid names before a request %s',
  async (name) => {
    await ready()
    fireEvent.change(screen.getByLabelText('Display name'), {
      target: { value: name },
    })
    fireEvent.submit(screen.getByRole('form', { name: 'Edit profile' }))
    expect(screen.getByRole('alert')).toHaveTextContent('display name')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('Display name')).toHaveFocus()
  },
)
it('preserves the draft after a failed save and retries', async () => {
  await ready()
  const u = user()
  await u.clear(screen.getByLabelText('Display name'))
  await u.type(screen.getByLabelText('Display name'), 'Grace')
  fetchMock.mockResolvedValueOnce(response({ detail: 'Unavailable' }, 500))
  await u.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('could not save')
  expect(screen.getByLabelText('Display name')).toHaveValue('Grace')
  fetchMock.mockResolvedValueOnce(
    response({ ...profile, display_name: 'Grace' }),
  )
  await u.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled(),
  )
})
it('blocks repeat saves while pending', async () => {
  await ready()
  fireEvent.change(screen.getByLabelText('Display name'), {
    target: { value: 'Grace' },
  })
  const pending = deferred<Response>()
  fetchMock.mockReturnValueOnce(pending.promise)
  fireEvent.submit(screen.getByRole('form', { name: 'Edit profile' }))
  fireEvent.submit(screen.getByRole('form', { name: 'Edit profile' }))
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled()
  await act(async () =>
    pending.resolve(response({ ...profile, display_name: 'Grace' })),
  )
})
it('allows retry after an initial load error', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('Network'))
  await mount()
  expect(screen.getByRole('alert')).toHaveTextContent('load your profile')
  await user().click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByLabelText('Display name')).toHaveValue(
    'Ada Lovelace',
  )
})
it('links to sign in on a missing session', async () => {
  fetchMock.mockResolvedValueOnce(
    response({ detail: 'Not authenticated' }, 401),
  )
  await mount()
  expect(screen.getByRole('alert')).toHaveTextContent('session')
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
    'href',
    '/login',
  )
  expect(screen.queryByLabelText('Display name')).not.toBeInTheDocument()
})
it('stops editing when the session expires during save', async () => {
  await ready()
  fireEvent.change(screen.getByLabelText('Display name'), {
    target: { value: 'Grace' },
  })
  fetchMock.mockResolvedValueOnce(
    response({ detail: 'Not authenticated' }, 401),
  )
  await user().click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('session')
  expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute(
    'href',
    '/login',
  )
})
it.each([
  new File(['bad'], 'photo.svg', { type: 'image/svg+xml' }),
  new File([new Uint8Array(2097153)], 'big.png', { type: 'image/png' }),
])('rejects unsupported or oversized photos before upload', async (file) => {
  await ready()
  fireEvent.change(screen.getByLabelText('Choose profile photo'), {
    target: { files: [file] },
  })
  expect(screen.getByRole('alert')).toBeInTheDocument()
  expect(fetchMock).toHaveBeenCalledTimes(1)
})
async function choosePhoto() {
  const file = new File(['local-image'], 'photo.png', { type: 'image/png' })
  fireEvent.change(screen.getByLabelText('Choose profile photo'), {
    target: { files: [file] },
  })
  await waitFor(() =>
    expect(
      screen
        .getByRole('img', { name: 'New photo preview' })
        .querySelector('img'),
    ).not.toBeNull(),
  )
  fireEvent.load(
    screen
      .getByRole('img', { name: 'New photo preview' })
      .querySelector('img')!,
  )
  return file
}
it('previews a photo and uploads multipart only after save', async () => {
  await ready()
  const file = await choosePhoto()
  expect(fetchMock).toHaveBeenCalledTimes(1)
  fetchMock.mockResolvedValueOnce(
    response({
      ...profile,
      avatar_url: 'https://res.cloudinary.com/test/photo.webp',
    }),
  )
  await user().click(screen.getByRole('button', { name: 'Save changes' }))
  const [path, options] = fetchMock.mock.calls[1]
  expect(path).toBe('/users/me/avatar')
  expect(options.method).toBe('POST')
  expect(options.credentials).toBe('same-origin')
  expect(options.body.get('file')).toBe(file)
  expect(options.headers).toBeUndefined()
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled(),
  )
})
it('removes a saved photo only after save', async () => {
  fetchMock.mockResolvedValueOnce(
    response({
      ...profile,
      avatar_url: 'https://res.cloudinary.com/test/photo.webp',
    }),
  )
  await ready()
  await user().click(screen.getByRole('button', { name: 'Remove photo' }))
  expect(fetchMock).toHaveBeenCalledTimes(1)
  fetchMock.mockResolvedValueOnce(response())
  await user().click(screen.getByRole('button', { name: 'Save changes' }))
  expect(fetchMock).toHaveBeenLastCalledWith(
    '/users/me/avatar',
    expect.objectContaining({ method: 'DELETE' }),
  )
})
it('keeps an unsaved photo when the name saved but photo failed', async () => {
  await ready()
  fireEvent.change(screen.getByLabelText('Display name'), {
    target: { value: 'Grace' },
  })
  await choosePhoto()
  fetchMock
    .mockResolvedValueOnce(response({ ...profile, display_name: 'Grace' }))
    .mockResolvedValueOnce(response({ detail: 'Unavailable' }, 502))
  await user().click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('name was saved')
  expect(screen.getByLabelText('Display name')).toHaveValue('Grace')
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled()
  fetchMock.mockResolvedValueOnce(
    response({
      ...profile,
      display_name: 'Grace',
      avatar_url: 'https://res.cloudinary.com/test/photo.webp',
    }),
  )
  await user().click(screen.getByRole('button', { name: 'Save changes' }))
  expect(
    fetchMock.mock.calls.filter(([, opts]) => opts.method === 'PATCH'),
  ).toHaveLength(1)
})
it('shows initials when a saved photo cannot load', async () => {
  fetchMock.mockResolvedValueOnce(
    response({
      ...profile,
      avatar_url: 'https://res.cloudinary.com/test/broken.webp',
    }),
  )
  await ready()
  const avatar = screen.getByRole('img', { name: 'Your profile photo' })
  fireEvent.error(avatar.querySelector('img')!)
  expect(avatar).toHaveTextContent('AL')
})
it('rejects a browser-unreadable draft and preserves the saved avatar', async () => {
  await ready()
  await choosePhoto()
  fireEvent.error(
    screen
      .getByRole('img', { name: 'New photo preview' })
      .querySelector('img')!,
  )
  expect(screen.getByRole('alert')).toHaveTextContent('display this photo')
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
})

it('allows saving after selecting the same decoded photo twice', async () => {
  await ready()
  const file = await choosePhoto()
  const firstImage = screen
    .getByRole('img', { name: 'New photo preview' })
    .querySelector('img')
  fireEvent.change(screen.getByLabelText('Choose profile photo'), {
    target: { files: [file] },
  })
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Change photo' })).toBeEnabled(),
  )
  const nextImage = screen
    .getByRole('img', { name: 'New photo preview' })
    .querySelector('img')
  // Browsers dispatch a cached load for a new image element, not an unchanged src.
  if (nextImage && nextImage !== firstImage) fireEvent.load(nextImage)
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled()
})

it('warns that draft changes were not saved when the session expires', async () => {
  await ready()
  fireEvent.change(screen.getByLabelText('Display name'), {
    target: { value: 'Grace' },
  })
  fetchMock.mockResolvedValueOnce(
    response({ detail: 'Not authenticated' }, 401),
  )
  await user().click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('not saved')
})
it('reports a saved name accurately when the photo request loses the session', async () => {
  await ready()
  fireEvent.change(screen.getByLabelText('Display name'), {
    target: { value: 'Grace' },
  })
  await choosePhoto()
  fetchMock
    .mockResolvedValueOnce(response({ ...profile, display_name: 'Grace' }))
    .mockResolvedValueOnce(response({}, 401))
  await user().click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('name was saved')
  expect(screen.getByRole('alert')).toHaveTextContent('photo was not saved')
})
it('states the exact MiB file size limit', async () => {
  await ready()
  fireEvent.change(screen.getByLabelText('Choose profile photo'), {
    target: {
      files: [
        new File([new Uint8Array(2097153)], 'big.png', { type: 'image/png' }),
      ],
    },
  })
  expect(screen.getByRole('alert')).toHaveTextContent('2 MiB')
})
it.each(['Ada\u202eAdmin', 'Ada\u2066Admin', 'Ada\u200bAdmin'])(
  'rejects spoofing format controls locally %s',
  async (name) => {
    await ready()
    fireEvent.change(screen.getByLabelText('Display name'), {
      target: { value: name },
    })
    fireEvent.submit(screen.getByRole('form', { name: 'Edit profile' }))
    expect(screen.getByRole('alert')).toHaveTextContent('display name')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  },
)
it('labels a saved profile photo separately from a draft preview', async () => {
  fetchMock.mockResolvedValueOnce(
    response({
      ...profile,
      avatar_url: 'https://res.cloudinary.com/test/photo.webp',
    }),
  )
  await ready()
  expect(
    screen.getByRole('img', { name: 'Your profile photo' }),
  ).toBeInTheDocument()
})
it('navigates to workspaces inside the SPA', async () => {
  await ready()
  await user().click(screen.getByRole('link', { name: 'Back to workspaces' }))
  expect(
    await screen.findByRole('heading', { name: 'Your workspaces' }),
  ).toBeInTheDocument()
})
it('retains the workspace header tagline alongside account navigation', async () => {
  fetchMock.mockResolvedValueOnce(response([]))
  await act(async () => {
    render(
      <MemoryRouter initialEntries={['/app/workspaces']}>
        <App />
      </MemoryRouter>,
    )
  })
  expect(screen.getByText('Your team, in one place')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'My profile' })).toBeInTheDocument()
})
it('explains an upload rate limit without discarding the draft', async () => {
  await ready()
  await choosePhoto()
  fetchMock.mockResolvedValueOnce(response({}, 429))
  await user().click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Too many photo uploads',
  )
  expect(screen.getByRole('alert')).toHaveTextContent('up to 15 minutes')
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled()
})
it('stops the second write after navigation unmounts a pending save', async () => {
  await ready()
  fireEvent.change(screen.getByLabelText('Display name'), {
    target: { value: 'Grace' },
  })
  await choosePhoto()
  const pending = deferred<Response>()
  fetchMock.mockReturnValueOnce(pending.promise)
  await user().click(screen.getByRole('button', { name: 'Save changes' }))
  fetchMock.mockResolvedValueOnce(response([]))
  await user().click(screen.getByRole('link', { name: 'Back to workspaces' }))
  expect(
    await screen.findByRole('heading', { name: 'Your workspaces' }),
  ).toBeInTheDocument()
  await act(async () =>
    pending.resolve(response({ ...profile, display_name: 'Grace' })),
  )
  expect(
    fetchMock.mock.calls.filter(
      ([path, opts]) => path === '/users/me/avatar' && opts.method === 'POST',
    ),
  ).toHaveLength(0)
})
it('gives removal-specific recovery when the session expires after saving the name', async () => {
  fetchMock.mockResolvedValueOnce(
    response({
      ...profile,
      avatar_url: 'https://res.cloudinary.com/test/photo.webp',
    }),
  )
  await ready()
  fireEvent.change(screen.getByLabelText('Display name'), {
    target: { value: 'Grace' },
  })
  await user().click(screen.getByRole('button', { name: 'Remove photo' }))
  fetchMock
    .mockResolvedValueOnce(
      response({
        ...profile,
        display_name: 'Grace',
        avatar_url: 'https://res.cloudinary.com/test/photo.webp',
      }),
    )
    .mockResolvedValueOnce(response({}, 401))
  await user().click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'photo removal was not saved',
  )
  expect(screen.getByRole('alert')).not.toHaveTextContent(
    'select your photo again',
  )
})

vi.mock('@/features/workspaces/workspacePreferences', () => ({
  getDefaultWorkspace: async () => null,
  setDefaultWorkspace: async (id: string | null) => id,
  workspacePath: (id: string) =>
    `/app/workspaces/${encodeURIComponent(id)}/members`,
}))
