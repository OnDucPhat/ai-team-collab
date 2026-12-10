import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('App', () => {
  it('renders the workspace route directly', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('[]', { status: 200 }))
    try {
      render(
        <MemoryRouter initialEntries={['/app/workspaces']}>
          <App />
        </MemoryRouter>,
      )
      expect(await screen.findByText('No workspaces yet.')).toBeVisible()
      expect(
        screen.getByRole('heading', { level: 1, name: 'Your workspaces' }),
      ).toBeVisible()
    } finally {
      fetch.mockRestore()
    }
  })
  it('renders the landing page', () => {
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    )

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: 'Your team, moving as one.',
      }),
    ).toBeVisible()
  })

  it.each([0, 1, 2])(
    'opens registration in the auth card from landing action %i',
    async (index) => {
      const user = userEvent.setup()
      render(
        <MemoryRouter>
          <App />
        </MemoryRouter>,
      )
      await user.click(
        screen.getAllByRole('link', { name: 'Create workspace' })[index],
      )
      expect(
        await screen.findByRole('heading', { name: 'Create your account' }),
      ).toBeVisible()
    },
  )

  it('opens the unified auth card in registration mode at /register', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn<typeof fetch>()
        .mockResolvedValue(new Response('{}', { status: 401 })),
    )
    render(
      <MemoryRouter initialEntries={['/register']}>
        <App />
      </MemoryRouter>,
    )
    expect(
      await screen.findByRole('heading', { name: 'Create your account' }),
    ).toBeVisible()
  })

  it('opens login from the landing page and restores the session', async () => {
    const user = userEvent.setup()
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('{}', { status: 401 }))
    vi.stubGlobal('fetch', fetchMock)
    render(
      <MemoryRouter>
        <App />
      </MemoryRouter>,
    )

    await user.click(screen.getAllByRole('link', { name: 'Sign in' })[0])

    expect(
      await screen.findByRole('heading', { name: 'Welcome back' }),
    ).toBeVisible()
    expect(fetchMock).toHaveBeenCalledWith('/auth/session', {
      credentials: 'include',
    })
  })
})

vi.mock('@/features/workspaces/workspacePreferences', () => ({
  getDefaultWorkspace: async () => null,
  setDefaultWorkspace: async (id: string | null) => id,
  workspacePath: (id: string) =>
    `/app/workspaces/${encodeURIComponent(id)}/members`,
}))
