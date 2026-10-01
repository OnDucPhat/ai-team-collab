import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { App } from './App'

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
})
