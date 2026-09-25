import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { BrowserPreview } from './BrowserPreview'
import type { PreviewView } from './types'

const renderPreview = (view: PreviewView) => {
  render(<BrowserPreview view={view} label="Preview" />)
  return screen.getByRole('img', { name: 'Preview' })
}

describe('BrowserPreview', () => {
  it.each([
    ['overview', 'general'],
    ['context', 'sprint-planning'],
    ['review', 'sprint-planning'],
  ] as const)(
    'addresses the %s composer to the channel it shows',
    (view, channel) => {
      const preview = renderPreview(view)

      expect(preview).toHaveTextContent(`# ${channel}`)
      expect(preview).toHaveTextContent(`Message #${channel}`)
    },
  )

  it.each([
    ['overview', '10:19 AM'],
    ['context', '9:52 AM'],
  ] as const)('dates the %s summary after its last message', (view, time) => {
    expect(renderPreview(view)).toHaveTextContent(`Last updated ${time}`)
  })

  it.each(['overview', 'context', 'review', 'board'] as const)(
    'draws the %s icons as SVG, not font glyphs',
    (view) => {
      expect(
        renderPreview(view).textContent!.match(/[^\p{ASCII}\p{L}\p{P}\s]/gu) ??
          [],
      ).toEqual([])
    },
  )
})
