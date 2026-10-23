import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { MessageAuthor } from './MessageAuthor'
import { isMessage } from './messagesApi'

describe('MessageAuthor', () => {
  it.each(['owner', 'admin', 'member', null] as const)(
    'names the author role %s without relying on color',
    (role) => {
      render(<MessageAuthor name="Alice" role={role} />)
      expect(screen.getByText('Alice')).toBeVisible()
      expect(
        screen.getByText(
          role ? role[0].toUpperCase() + role.slice(1) : 'Former member',
        ),
      ).toBeVisible()
    },
  )
  it('rejects a forged role from the API', () => {
    expect(
      isMessage({
        id: 'id',
        channel_id: 'c',
        author_id: 'a',
        author_name: 'A',
        content: 'hi',
        created_at: '2026-10-22T00:00:00Z',
        author_role: 'superadmin',
      }),
    ).toBe(false)
  })
})
