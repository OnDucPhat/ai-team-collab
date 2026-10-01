import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { LandingPage } from './LandingPage'
import { productFeatures } from './productFeatures'

const linksIn = (element: HTMLElement) =>
  within(element)
    .getAllByRole('link')
    .map((link) => [link.textContent, link.getAttribute('href')])

describe('LandingPage', () => {
  it('presents the page outline as headings', () => {
    render(<LandingPage />)
    const headings = screen
      .getAllByRole('heading')
      .filter((heading) => !heading.closest('[role="img"]'))
      .map(
        (heading) => `${heading.tagName.toLowerCase()} ${heading.textContent}`,
      )

    expect(headings).toEqual([
      'h1 Your team, moving as one.',
      'h2 From conversation to completion.',
      ...productFeatures.map((feature) => `h3 ${feature.title}`),
      'h2 Bring your team into one workspace.',
    ])
    expect(
      screen.getByText('Keep decisions and tasks next to the conversation.'),
    ).toBeVisible()
  })

  it('links the navigation to sections that exist on the page', () => {
    render(<LandingPage />)

    expect(
      linksIn(screen.getByRole('navigation', { name: 'Primary navigation' })),
    ).toEqual([
      ['Product', '#product'],
      ['For teams', '#teams'],
    ])
    for (const link of screen.getAllByRole('link')) {
      const href = link.getAttribute('href')!
      if (!href.startsWith('#')) continue
      expect(
        document.getElementById(href.slice(1)),
        `target of ${href}`,
      ).not.toBeNull()
    }
  })

  it('shows the copyright and the footer links', () => {
    render(<LandingPage />)
    const footer = screen.getByRole('contentinfo')

    expect(within(footer).getByText('© 2026 6Agents')).toBeVisible()
    expect(
      linksIn(
        within(footer).getByRole('navigation', { name: 'Footer navigation' }),
      ),
    ).toEqual([
      ['Product', '#product'],
      ['For teams', '#teams'],
      ['Back to top', '#top'],
      ['My workspaces', '/app/workspaces'],
    ])
  })

  it('keeps the account actions as buttons that do not navigate', () => {
    render(<LandingPage />)
    const createButtons = screen.getAllByRole('button', {
      name: 'Create workspace',
    })
    const signInButtons = screen.getAllByRole('button', {
      name: 'Sign in',
      hidden: true,
    })

    expect(createButtons).toHaveLength(3)
    expect(signInButtons).toHaveLength(2)
    for (const button of [...createButtons, ...signInButtons]) {
      expect(button).toHaveAttribute('type', 'button')
    }
    expect(screen.queryByRole('link', { name: 'Create workspace' })).toBeNull()
  })

  it('describes each product preview as a labelled image below the headline', () => {
    render(<LandingPage />)
    const previews = screen.getAllByRole('img')

    expect(
      previews.map((preview) => preview.getAttribute('aria-label')),
    ).toEqual([
      '6Agents workspace in a browser with team chat and AI suggested tasks',
      ...productFeatures.map((feature) => feature.previewLabel),
    ])
    const headline = screen.getByRole('heading', { level: 1 })
    expect(headline.compareDocumentPosition(previews[0])).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  it('hides every decorative graphic from assistive technology', () => {
    const { container } = render(<LandingPage />)
    const graphics = [...container.querySelectorAll('svg')].filter(
      (svg) => !svg.closest('[role="img"]'),
    )

    expect(graphics.length).toBeGreaterThan(0)
    for (const svg of graphics)
      expect(svg).toHaveAttribute('aria-hidden', 'true')
  })

  it('renders every feature alike so the layout alternates by position', () => {
    render(<LandingPage />)
    const articles = screen.getAllByRole('article')

    expect(articles).toHaveLength(productFeatures.length)
    expect(new Set(articles.map((article) => article.className)).size).toBe(1)
  })
})
