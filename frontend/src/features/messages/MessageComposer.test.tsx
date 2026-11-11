import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'
import { expect, it, vi } from 'vitest'
import { MessageComposer } from './MessageComposer'
import type { MentionCandidate } from './messagesApi'

const members: MentionCandidate[] = [
  { user_id: 'u-ada', display_name: 'Ada' },
  { user_id: 'u-alan', display_name: 'Alan' },
  { user_id: 'u-grace', display_name: 'Grace' },
]

function Harness({
  candidates,
  onSend = () => {},
}: {
  candidates?: MentionCandidate[]
  onSend?: () => void
}) {
  const [draft, setDraft] = useState('')
  const ref = useRef<HTMLTextAreaElement>(null)
  return (
    <MessageComposer
      kind="Message"
      draft={draft}
      sending={false}
      canPost
      inputRef={ref}
      mentionCandidates={candidates}
      onDraft={setDraft}
      onSend={onSend}
    />
  )
}

it('suggests matching members while typing a mention', async () => {
  const user = userEvent.setup()
  render(<Harness candidates={members} />)
  await user.type(screen.getByRole('combobox', { name: 'Message' }), 'hi @Ad')
  const list = await screen.findByRole('listbox', { name: 'Mention a member' })
  expect(within(list).getByRole('option', { name: 'Ada' })).toBeVisible()
  expect(within(list).queryByRole('option', { name: 'Alan' })).toBeNull()
  expect(within(list).queryByRole('option', { name: 'Grace' })).toBeNull()
})

it('inserts the chosen member and does not send on Enter', async () => {
  const user = userEvent.setup()
  const onSend = vi.fn()
  render(<Harness candidates={members} onSend={onSend} />)
  const box = screen.getByRole('combobox', { name: 'Message' })
  await user.type(box, 'hi @Al')
  await screen.findByRole('listbox')
  await user.keyboard('{Enter}')
  expect(box).toHaveValue('hi @Alan ')
  expect(onSend).not.toHaveBeenCalled()
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
})

it('closes the suggestions on Escape without sending', async () => {
  const user = userEvent.setup()
  const onSend = vi.fn()
  render(<Harness candidates={members} onSend={onSend} />)
  const box = screen.getByRole('combobox', { name: 'Message' })
  await user.type(box, '@A')
  await screen.findByRole('listbox')
  await user.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  await user.keyboard('{Enter}')
  expect(onSend).toHaveBeenCalledTimes(1)
})

it('sends on Enter when no mention list is available', async () => {
  const user = userEvent.setup()
  const onSend = vi.fn()
  render(<Harness onSend={onSend} />)
  const box = screen.getByRole('textbox', { name: 'Message' })
  await user.type(box, 'plain text')
  expect(screen.queryByRole('listbox')).toBeNull()
  await user.keyboard('{Enter}')
  expect(onSend).toHaveBeenCalledTimes(1)
})
