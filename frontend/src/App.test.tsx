import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import App from './App'

describe('App', () => {
  it('renders the 6Agents landing page and core workflow', () => {
    const markup = renderToStaticMarkup(<App />)
    expect(markup).toContain('Your team, moving as one.')
    expect(markup).toContain('From conversation to completion.')
    expect(markup).toContain('Keep every decision in context.')
    expect(markup).toContain('Turn messages into reviewed tasks.')
    expect(markup).toContain('See the work move forward.')
    expect(markup).toContain('Bring your team into one workspace.')
    expect(markup).toContain('<footer class="site-footer">© 2026 6Agent</footer>')
  })

  it('provides descriptive alternative text for product screenshots', () => {
    const markup = renderToStaticMarkup(<App />)
    expect(markup.match(/<img/g)).toHaveLength(4)
    expect(markup).not.toContain('alt=""')
  })

  it('renders each Create workspace control as a button that does not navigate', () => {
    const markup = renderToStaticMarkup(<App />)
    const openingTags = markup.match(/<[^>]+>Create workspace</g) ?? []
    expect(openingTags).toHaveLength(3)
    for (const tag of openingTags) {
      expect(tag).toMatch(/^<button[^>]* type="button"/)
    }
  })
})
