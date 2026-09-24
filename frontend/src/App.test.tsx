import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import App from './App'
import { features } from './landing/features'

type Element = { attrs: string; inner: string }

const markup = renderToStaticMarkup(<App />)

const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
const attr = (attrs: string, name: string) => attrs.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
const elements = (html: string, tag: string): Element[] =>
  [...html.matchAll(new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, 'g'))].map(
    ([, attrs, inner]) => ({ attrs, inner }),
  )
const labelled = (html: string, tag: string, label: string) => {
  const match = elements(html, tag).find(({ attrs }) => attr(attrs, 'aria-label') === label)
  if (!match) throw new Error(`no <${tag}> labelled "${label}"`)
  return match
}
const nameOf = ({ attrs, inner }: Element) => attr(attrs, 'aria-label') ?? text(inner)
const links = (html: string) =>
  elements(html, 'a').map((link) => [nameOf(link), attr(link.attrs, 'href')])
const buttons = (html: string) =>
  elements(html, 'button').map((button) => ({ name: nameOf(button), attrs: button.attrs }))
const byId = (id: string) =>
  [...markup.matchAll(/<(\w+)\b([^>]*)>/g)].find(([, , attrs]) => attr(attrs, 'id') === id)

const header = elements(markup, 'header')[0].inner
const footer = elements(markup, 'footer')[0].inner

describe('App', () => {
  it('presents the page outline as headings', () => {
    const headings = [...markup.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/g)].map(
      ([, level, inner]) => `h${level} ${text(inner)}`,
    )
    expect(headings).toEqual([
      'h1 Your team, moving as one.',
      'h2 From conversation to completion.',
      ...features.map((feature) => `h3 ${feature.title}`),
      'h2 Bring your team into one workspace.',
    ])
    expect(text(markup)).toContain('Keep decisions and tasks next to the conversation.')
  })

  it('links the primary navigation to sections on the page', () => {
    expect(links(labelled(header, 'nav', 'Primary navigation').inner)).toEqual([
      ['Product', '#product'],
      ['For teams', '#teams'],
    ])
    for (const [, href] of links(markup))
      expect(byId(href!.slice(1)), `target of ${href}`).toBeDefined()
  })

  it('offers a closed menu with the same navigation for small screens', () => {
    const toggle = buttons(header).find(({ name }) => name === 'Menu')
    expect(toggle).toBeDefined()
    expect(attr(toggle!.attrs, 'type')).toBe('button')
    expect(attr(toggle!.attrs, 'aria-expanded')).toBe('false')

    const panelId = attr(toggle!.attrs, 'aria-controls')!
    const [, tag, attrs] = byId(panelId) ?? []
    expect(tag).toBe('nav')
    expect(attr(attrs!, 'hidden')).toBe('')
    const panel = labelled(header, 'nav', attr(attrs!, 'aria-label')!).inner
    expect(links(panel)).toEqual([
      ['Product', '#product'],
      ['For teams', '#teams'],
    ])
    expect(buttons(panel).map(({ name }) => name)).toEqual(['Sign in'])
  })

  it('shows the copyright and the footer links', () => {
    expect(elements(footer, 'p').map(({ inner }) => text(inner))).toEqual(['© 2026 6Agents'])
    expect(links(labelled(footer, 'nav', 'Footer navigation').inner)).toEqual([
      ['Product', '#product'],
      ['For teams', '#teams'],
      ['Back to top', '#top'],
    ])
  })

  it('keeps the account actions as buttons that do not navigate', () => {
    const actions = buttons(markup).filter(
      ({ name }) => name === 'Create workspace' || name === 'Sign in',
    )
    expect(actions.map(({ name }) => name).sort()).toEqual([
      'Create workspace',
      'Create workspace',
      'Create workspace',
      'Sign in',
      'Sign in',
    ])
    for (const { attrs } of actions) expect(attr(attrs, 'type')).toBe('button')
    expect(links(markup).map(([name]) => name)).not.toContain('Create workspace')
  })

  it('describes each product preview as a labelled image below the headline', () => {
    const previews = [...markup.matchAll(/<\w+\b([^>]*\srole="img"[^>]*)>/g)]
    expect(previews.map(([, attrs]) => attr(attrs, 'aria-label'))).toEqual([
      '6Agents workspace in a browser with team chat and AI suggested tasks',
      ...features.map((feature) => feature.alt),
    ])
    expect(text(markup)).toContain('6agents.local/workspace/acme')
    expect(markup.indexOf('<h1')).toBeLessThan(previews[0].index!)
  })

  it('hides the decorative ribbons from assistive technology', () => {
    const ribbonRoots = markup.match(/<[^>]*class="page-ribbons[" ][^>]*>/g) ?? []
    expect(ribbonRoots.length).toBeGreaterThan(0)
    for (const tag of ribbonRoots) expect(attr(tag, 'aria-hidden')).toBe('true')
    expect(markup).toMatch(/class="(?:[^"]*\s)?ribbon(?:\s[^"]*)?"/)
  })

  it('renders every feature alike so the layout alternates by position', () => {
    const articles = [...markup.matchAll(/<article\b([^>]*)>/g)].map(([, attrs]) =>
      attr(attrs, 'class'),
    )
    expect(articles).toEqual(features.map(() => 'feature'))
  })
})
