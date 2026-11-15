import { expect, it } from 'vitest'
import type { Message } from './messagesApi'
import {
  applyVersion,
  recordVersion,
  versionOf,
  type MessageVersions,
} from './messageVersions'

const original: Message = {
  id: 'm1',
  channel_id: 'c1',
  author_id: 'a1',
  author_name: 'Ada',
  content: 'Launch plan',
  created_at: '2026-10-19T01:00:00Z',
  edited_at: null,
  deleted_at: null,
  reply_count: 0,
  highlights: [[0, 6]],
}
const edited = {
  ...original,
  content: 'Release plan',
  edited_at: '2026-10-19T02:00:00Z',
}
const deleted = {
  ...original,
  content: '',
  deleted_at: '2026-10-19T03:00:00Z',
}

it('keeps a deletion over any stale live copy', () => {
  const known = versionOf(deleted)
  expect(applyVersion(original, known)).toMatchObject({
    content: '',
    deleted_at: deleted.deleted_at,
  })
  expect(applyVersion(edited, known).deleted_at).toBe(deleted.deleted_at)
  expect(applyVersion(edited, known).content).toBe('')
})

it('applies only an edit newer than the copy it reconciles', () => {
  const known = versionOf(edited)
  expect(applyVersion(original, known).content).toBe('Release plan')
  expect(applyVersion(edited, known)).toBe(edited)
  const older = {
    ...edited,
    content: 'Old text',
    edited_at: '2026-10-19T01:30:00Z',
  }
  expect(applyVersion(older, known).content).toBe('Release plan')
})

it('drops highlights from a search hit whose text changed', () => {
  const view = applyVersion(original, versionOf(edited))
  expect(view.content).toBe('Release plan')
  expect(view.highlights).toBeUndefined()
  expect(applyVersion(original, versionOf(original)).highlights).toEqual([
    [0, 6],
  ])
})

it('ignores an edit that arrives after the deletion of the same message', () => {
  let versions: MessageVersions = new Map()
  versions = recordVersion(versions, 'm1', versionOf(deleted))
  const later = recordVersion(versions, 'm1', versionOf(edited))
  expect(later).toBe(versions)
  expect(later.get('m1')?.deleted_at).toBe(deleted.deleted_at)
})

it('records a later edit and returns the same map for an earlier one', () => {
  let versions: MessageVersions = new Map()
  versions = recordVersion(versions, 'm1', versionOf(edited))
  const same = recordVersion(versions, 'm1', versionOf(original))
  expect(same).toBe(versions)
  const newer = recordVersion(versions, 'm1', {
    content: 'Final plan',
    edited_at: '2026-10-19T04:00:00Z',
    deleted_at: null,
  })
  expect(newer).not.toBe(versions)
  expect(newer.get('m1')?.content).toBe('Final plan')
  expect(versions.get('m1')?.content).toBe('Release plan')
})
