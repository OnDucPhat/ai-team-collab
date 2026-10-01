import {
  render as renderComponent,
  screen,
  within,
} from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { SiteHeader } from './SiteHeader'

const render = (element: ReactElement) =>
  renderComponent(element, { wrapper: MemoryRouter })

const openMenu = async () => {
  const user = userEvent.setup()
  render(<SiteHeader />)
  const toggle = screen.getByRole('button', { name: 'Menu' })
  await user.click(toggle)
  return {
    user,
    toggle,
    menu: screen.getByRole('navigation', { name: 'Site menu' }),
  }
}

describe('SiteHeader menu', () => {
  it('starts closed', () => {
    render(<SiteHeader />)

    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    expect(screen.queryByRole('navigation', { name: 'Site menu' })).toBeNull()
  })

  it('opens a panel with the same navigation', async () => {
    const { toggle, menu } = await openMenu()

    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(toggle).toHaveAttribute('aria-controls', menu.id)
    expect(
      within(menu)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Product', '#product'],
      ['For teams', '#teams'],
    ])
    expect(
      within(menu).getByRole('button', { name: 'Sign in' }),
    ).toHaveAttribute('type', 'button')
  })

  it('closes on Escape and returns focus to the toggle', async () => {
    const { user, toggle, menu } = await openMenu()
    await user.tab()
    expect(within(menu).getByRole('link', { name: 'Product' })).toHaveFocus()
    await user.keyboard('{Escape}')

    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(toggle).toHaveFocus()
    expect(screen.queryByRole('navigation', { name: 'Site menu' })).toBeNull()
  })

  it('closes after a link is chosen', async () => {
    const { user, toggle, menu } = await openMenu()
    await user.click(within(menu).getByRole('link', { name: 'Product' }))

    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('navigation', { name: 'Site menu' })).toBeNull()
  })
})
