import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import App from './App'

describe('App', () => {
  it('renders the frontend operational state', () => {
    const markup = renderToStaticMarkup(<App />)

    expect(markup).toContain('AI Team Collaboration')
    expect(markup).toContain('Frontend operational')
  })
})
