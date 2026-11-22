import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ChannelsPage } from './ChannelsPage'

vi.mock('@/lib/realtime', () => ({
  RealtimeClient: class {
    start() {}
    stop() {}
  },
}))
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json([])),
  )
})
afterEach(() => vi.unstubAllGlobals())

it.each([
  [true, false],
  [false, true],
])(
  'keeps private=%s independent from announcement=%s',
  async (canCreatePrivate, canCreateAnnouncement) => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <ChannelsPage
          workspaceId="w"
          collapsed={new Set()}
          onToggleCategory={() => {}}
          loadWorkspace={async () => ({
            id: 'w',
            name: 'Team',
            canCreatePrivate,
            canCreateAnnouncement,
          })}
          loadMemberCandidates={async () => []}
          Switcher={() => null}
        />
      </MemoryRouter>,
    )
    await user.click(
      await screen.findByRole('button', { name: 'Create channel' }),
    )
    expect(screen.getByRole('radio', { name: 'Announcement' })).toHaveProperty(
      'disabled',
      !canCreateAnnouncement,
    )
    expect(screen.getByRole('radio', { name: 'Private' })).toHaveProperty(
      'disabled',
      !canCreatePrivate,
    )
  },
)
