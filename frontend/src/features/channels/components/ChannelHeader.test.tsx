import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { channelFixtures } from '../channelFixtures'
import { ChannelHeader } from './ChannelHeader'

it('opens organization from the shared header and hides it from non-managers', async () => {
  const user = userEvent.setup()
  const onAction = vi.fn()
  const view = render(
    <ChannelHeader
      channel={channelFixtures[0]}
      pending={false}
      onAction={onAction}
    />,
  )
  const trigger = screen.getByRole('button', { name: 'Channel actions' })
  await user.click(trigger)
  await user.click(screen.getByRole('menuitem', { name: 'Organize channel' }))
  expect(onAction).toHaveBeenCalledWith('organize', trigger)
  view.rerender(
    <ChannelHeader
      channel={{ ...channelFixtures[0], can_manage: false }}
      pending={false}
      onAction={onAction}
    />,
  )
  await user.click(trigger)
  expect(
    screen.queryByRole('menuitem', { name: 'Organize channel' }),
  ).not.toBeInTheDocument()
  expect(screen.getByRole('menuitem', { name: 'Members' })).toBeVisible()
})

it('navigates the channel menu by keyboard and restores focus on Escape', async () => {
  const user = userEvent.setup()
  render(
    <ChannelHeader
      channel={channelFixtures[0]}
      pending={false}
      onAction={vi.fn()}
    />,
  )
  const trigger = screen.getByRole('button', { name: 'Channel actions' })
  trigger.focus()
  await user.keyboard('{ArrowDown}')
  expect(screen.getByRole('menuitem', { name: 'Edit topic' })).toHaveFocus()
  await user.keyboard('{ArrowUp}')
  expect(
    screen.getByRole('menuitem', { name: 'Archive channel' }),
  ).toHaveFocus()
  await user.keyboard('{Home}{ArrowDown}')
  expect(screen.getByRole('menuitem', { name: 'Members' })).toHaveFocus()
  await user.keyboard('{End}')
  expect(
    screen.getByRole('menuitem', { name: 'Archive channel' }),
  ).toHaveFocus()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
  await user.keyboard('{ArrowUp}')
  expect(
    screen.getByRole('menuitem', { name: 'Archive channel' }),
  ).toHaveFocus()
})

it('opens with Enter and Space, closes on Tab and outside click, and supplies a stable dialog focus target', async () => {
  const user = userEvent.setup()
  const onAction = vi.fn()
  render(
    <>
      <ChannelHeader
        channel={channelFixtures[0]}
        pending={false}
        onAction={onAction}
      />
      <button type="button">Outside</button>
    </>,
  )
  const trigger = screen.getByRole('button', { name: 'Channel actions' })
  trigger.focus()
  await user.keyboard('{Enter}{Tab}')
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Outside' })).toHaveFocus()
  trigger.focus()
  await user.keyboard(' ')
  expect(screen.getByRole('menu')).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Outside' }))
  expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  await user.click(trigger)
  await user.click(screen.getByRole('menuitem', { name: 'Edit topic' }))
  expect(onAction).toHaveBeenCalledWith('topic', trigger)
})
