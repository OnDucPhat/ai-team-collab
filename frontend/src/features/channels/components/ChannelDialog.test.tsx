import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ChannelDialog, type ChannelDialogProps } from './ChannelDialog'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
})

function props(
  overrides: Partial<ChannelDialogProps> = {},
): ChannelDialogProps {
  return {
    mode: 'create',
    canCreatePrivate: true,
    canCreateAnnouncement: true,
    pending: false,
    error: '',
    returnFocus: null,
    onCancel: vi.fn(),
    onSubmit: vi.fn(),
    ...overrides,
  }
}

it('defaults to text and public while allowing announcement and visibility to be chosen independently', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn()
  render(<ChannelDialog {...props({ onSubmit })} />)
  expect(screen.getByRole('radio', { name: 'Text' })).toBeChecked()
  expect(screen.getByRole('radio', { name: 'Public' })).toBeChecked()
  await user.type(
    screen.getByRole('textbox', { name: 'Channel name' }),
    '  Team news  ',
  )
  await user.click(screen.getByRole('radio', { name: 'Announcement' }))
  expect(screen.getByRole('radio', { name: 'Public' })).toBeChecked()
  await user.click(screen.getByRole('radio', { name: 'Private' }))
  expect(screen.getByRole('radio', { name: 'Announcement' })).toBeChecked()
  await user.click(screen.getByRole('button', { name: 'Create' }))
  expect(onSubmit).toHaveBeenCalledWith('Team news', 'private', 'announcement')
})

it('allows a member to create text but disables announcement and private choices', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn()
  render(
    <ChannelDialog
      {...props({
        canCreatePrivate: false,
        canCreateAnnouncement: false,
        onSubmit,
      })}
    />,
  )
  expect(screen.getByRole('radio', { name: 'Announcement' })).toBeDisabled()
  expect(screen.getByRole('radio', { name: 'Private' })).toBeDisabled()
  await user.type(
    screen.getByRole('textbox', { name: 'Channel name' }),
    'Discussion',
  )
  await user.click(screen.getByRole('button', { name: 'Create' }))
  expect(onSubmit).toHaveBeenCalledWith('Discussion', 'public', 'text')
})

it('does not silently downgrade the selected type after creator demotion', async () => {
  const user = userEvent.setup()
  const onSubmit = vi.fn()
  const view = render(<ChannelDialog {...props({ onSubmit })} />)
  await user.type(screen.getByRole('textbox', { name: 'Channel name' }), 'News')
  await user.click(screen.getByRole('radio', { name: 'Announcement' }))
  view.rerender(
    <ChannelDialog
      {...props({
        onSubmit,
        canCreatePrivate: false,
        canCreateAnnouncement: false,
      })}
    />,
  )
  await user.click(screen.getByRole('button', { name: 'Create' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Only workspace admins and owners can create announcement channels.',
  )
  expect(onSubmit).not.toHaveBeenCalled()
})
