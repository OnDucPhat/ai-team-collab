import { useState } from 'react'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation } from 'react-router'
import { expect, it, vi } from 'vitest'
import type { IconName } from '@/components/Icon'
import { channelFixtures } from '../channelFixtures'
import { ChannelSidebar } from './ChannelSidebar'

vi.mock('@/components/Icon', () => ({
  Icon: ({ name }: { name: IconName }) => (
    <span aria-hidden="true">{name}</span>
  ),
}))

function CurrentRoute() {
  return <output aria-label="Current route">{useLocation().pathname}</output>
}

it('replaces the public hash with a decorative lock and announces privacy once', () => {
  render(
    <MemoryRouter>
      <ChannelSidebar
        workspaceId="team"
        channels={[
          channelFixtures[0],
          {
            ...channelFixtures[0],
            id: 'secret',
            name: 'Secret',
            visibility: 'private',
          },
        ]}
        collapsed={new Set()}
        onToggle={vi.fn()}
      />
    </MemoryRouter>,
  )
  const sidebar = screen.getByRole('navigation', { name: 'Channels' })
  const publicLink = within(sidebar).getByRole('link', {
    name: 'General',
  })
  const privateLink = within(sidebar).getByRole('link', {
    name: /^Secret\s*Private$/,
  })
  expect(within(publicLink).getByText('#')).toBeVisible()
  expect(within(publicLink).queryByText('lock')).not.toBeInTheDocument()
  expect(within(privateLink).getByText('lock')).toBeVisible()
  expect(privateLink).toHaveAccessibleName('Secret Private')
  expect(within(privateLink).queryByText('#')).not.toBeInTheDocument()
  expect(within(privateLink).getAllByText('Private')).toHaveLength(1)
  expect(within(privateLink).queryByRole('img')).not.toBeInTheDocument()
})

it('updates the marker from server visibility without changing selection or navigation', async () => {
  const user = userEvent.setup()
  function Sidebar({ visibility }: { visibility: 'public' | 'private' }) {
    return (
      <MemoryRouter>
        <ChannelSidebar
          workspaceId="team"
          channelId="general"
          channels={[{ ...channelFixtures[0], visibility }]}
          collapsed={new Set()}
          onToggle={vi.fn()}
        />
        <CurrentRoute />
      </MemoryRouter>
    )
  }
  const view = render(<Sidebar visibility="private" />)
  const privateLink = screen.getByRole('link', { name: /^General\s*Private$/ })
  expect(privateLink).toHaveAttribute('aria-current', 'page')
  expect(within(privateLink).getByText('lock')).toBeVisible()
  expect(privateLink).toHaveAccessibleName('General Private')
  view.rerender(<Sidebar visibility="public" />)
  const publicLink = screen.getByRole('link', { name: 'General' })
  expect(publicLink).toHaveAttribute('aria-current', 'page')
  expect(within(publicLink).getByText('#')).toBeVisible()
  expect(within(publicLink).queryByText('lock')).not.toBeInTheDocument()
  expect(within(publicLink).queryByText('Private')).not.toBeInTheDocument()
  await user.click(publicLink)
  expect(screen.getByLabelText('Current route')).toHaveTextContent(
    '/app/workspaces/team/channels/general',
  )
})

it('keeps the selected private channel visible while collapsing its peers by mouse and keyboard', async () => {
  const user = userEvent.setup()
  function Sidebar() {
    const [collapsed, setCollapsed] = useState<Set<string | null>>(new Set())
    return (
      <MemoryRouter>
        <ChannelSidebar
          workspaceId="team"
          channelId="general"
          channels={[
            {
              ...channelFixtures[0],
              category: 'Projects',
              visibility: 'private',
            },
            {
              ...channelFixtures[0],
              id: 'other',
              name: 'Other',
              category: 'Projects',
            },
          ]}
          collapsed={collapsed}
          onToggle={(category) =>
            setCollapsed(
              collapsed.has(category) ? new Set() : new Set([category]),
            )
          }
        />
      </MemoryRouter>
    )
  }
  render(<Sidebar />)
  const toggle = screen.getByRole('button', {
    name: 'Projects',
    expanded: true,
  })
  await user.click(toggle)
  expect(screen.getByRole('link', { name: 'General Private' })).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Other' })).not.toBeInTheDocument()
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await user.keyboard('{Enter}')
  const link = screen.getByRole('link', { name: /^General\s*Private$/ })
  expect(link).toHaveAttribute('aria-current', 'page')
  expect(within(link).getByText('lock')).toBeVisible()
  expect(screen.getByRole('link', { name: 'Other' })).toBeVisible()
  await user.keyboard(' ')
  expect(screen.getByRole('link', { name: 'General Private' })).toBeVisible()
  expect(screen.queryByRole('link', { name: 'Other' })).not.toBeInTheDocument()
})

it('updates the visible selection in collapsed groups without reviving a removed private channel', () => {
  const channels = [
    { ...channelFixtures[0], visibility: 'private' as const },
    { ...channelFixtures[0], id: 'other', name: 'Other', category: 'Projects' },
  ]
  function Sidebar({
    channelId,
    removed = false,
  }: {
    channelId: string
    removed?: boolean
  }) {
    return (
      <MemoryRouter>
        <ChannelSidebar
          workspaceId="team"
          channelId={channelId}
          channels={removed ? channels.slice(1) : channels}
          collapsed={new Set([null, 'Projects'])}
          onToggle={vi.fn()}
        />
      </MemoryRouter>
    )
  }
  const view = render(<Sidebar channelId="general" />)
  expect(screen.getByRole('link', { name: 'General Private' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  expect(screen.queryByRole('link', { name: 'Other' })).not.toBeInTheDocument()
  view.rerender(<Sidebar channelId="other" />)
  expect(screen.getByRole('link', { name: 'Other' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  expect(
    screen.queryByRole('link', { name: 'General Private' }),
  ).not.toBeInTheDocument()
  view.rerender(<Sidebar channelId="general" removed />)
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Uncategorized' }),
  ).not.toBeInTheDocument()
})
