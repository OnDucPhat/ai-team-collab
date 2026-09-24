import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BrowserPreview } from './BrowserPreview'

type View = Parameters<typeof BrowserPreview>[0]['view']

const shown = (view: View) =>
  renderToStaticMarkup(<BrowserPreview view={view} label="Preview" />)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')

describe('BrowserPreview', () => {
  it.each([
    ['overview', 'general'],
    ['context', 'sprint-planning'],
    ['review', 'sprint-planning'],
  ] as const)('addresses the %s composer to the channel it shows', (view, channel) => {
    expect(shown(view)).toContain(`# ${channel}`)
    expect(shown(view)).toContain(`Message #${channel}`)
  })

  it.each([
    ['overview', '10:19 AM'],
    ['context', '9:52 AM'],
  ] as const)('dates the %s summary after its last message', (view, time) => {
    expect(shown(view)).toContain(`Last updated ${time}`)
  })

  it.each(['overview', 'context', 'review', 'board'] as const)(
    'draws the %s icons as SVG, not font glyphs',
    (view) => {
      expect(shown(view).match(/[^\p{ASCII}\p{L}\p{P}\s]/gu) ?? []).toEqual([])
    },
  )
})
