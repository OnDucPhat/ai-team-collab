import { afterEach, expect, it, vi } from 'vitest'
import {
  listMentionCandidates,
  MessageRequestError,
  resolveMentions,
} from './messagesApi'

const roster = [
  { user_id: 'u-ada', display_name: 'Ada' },
  { user_id: 'u-al', display_name: 'Al' },
  { user_id: 'u-alan', display_name: 'Alan Turing' },
]

afterEach(() => vi.unstubAllGlobals())

it('resolves a plain mention to its member id', () => {
  expect(resolveMentions('hi @Ada welcome', roster)).toEqual(['u-ada'])
})

it('matches the full name and not a shorter prefix', () => {
  expect(resolveMentions('ping @Alan Turing now', roster)).toEqual(['u-alan'])
})

it('ignores an at-sign that is part of a word such as an email', () => {
  expect(resolveMentions('mail ada@Ada.example', roster)).toEqual([])
})

it('deduplicates repeated mentions', () => {
  expect(resolveMentions('@Ada @Ada @Al.', roster).sort()).toEqual([
    'u-ada',
    'u-al',
  ])
})

it('lists members without the current user', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () =>
      Response.json({
        channel: { id: 'c', name: 'general', visibility: 'public' },
        current_user_id: 'me',
        members: [
          {
            user_id: 'me',
            display_name: 'Me',
            joined_at: '2026-01-01T00:00:00Z',
          },
          {
            user_id: 'u-ada',
            display_name: 'Ada',
            joined_at: '2026-01-01T00:00:00Z',
          },
        ],
      }),
    ),
  )
  const candidates = await listMentionCandidates(
    'w',
    'c',
    new AbortController().signal,
  )
  expect(candidates).toEqual([{ user_id: 'u-ada', display_name: 'Ada' }])
})

it('raises a request error when the members endpoint fails', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () => new Response(null, { status: 403 })),
  )
  await expect(
    listMentionCandidates('w', 'c', new AbortController().signal),
  ).rejects.toBeInstanceOf(MessageRequestError)
})
