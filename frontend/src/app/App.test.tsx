import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { App } from './App'

describe('App', () => {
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
    'opens registration from landing action %i and returns home',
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
        screen.getByRole('heading', { name: 'Create your account' }),
      ).toBeVisible()
      await user.click(screen.getByRole('link', { name: 'Back to home' }))
      expect(
        screen.getByRole('heading', { name: 'Your team, moving as one.' }),
      ).toBeVisible()
    },
  )

  it('opens registration directly at /register', () => {
    render(
      <MemoryRouter initialEntries={['/register']}>
        <App />
      </MemoryRouter>,
    )
    expect(
      screen.getByRole('heading', { name: 'Create your account' }),
    ).toBeVisible()
  })
})
