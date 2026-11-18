import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import { MessageItem } from './MessageItem'

const message = {
  id: 'm',
  channel_id: 'c',
  author_id: 'u',
  author_name: 'Ada',
  content: 'Write the report',
  created_at: '2026-11-16T00:00:00Z',
  reply_count: 1,
}

it('allows suggestions for a live message and removes the action after deletion', async () => {
  const user = userEvent.setup()
  const suggest = vi.fn()
  const view = render(<MessageItem message={message} onSuggestTask={suggest} />)
  await user.click(screen.getByRole('button', { name: 'Suggest task' }))
  expect(suggest).toHaveBeenCalledWith('m', expect.any(HTMLButtonElement))
  view.rerender(
    <MessageItem
      message={{ ...message, content: '', deleted_at: '2026-11-16T01:00:00Z' }}
      onSuggestTask={suggest}
    />,
  )
  expect(screen.getByText('This message was deleted.')).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Suggest task' }),
  ).not.toBeInTheDocument()
})
