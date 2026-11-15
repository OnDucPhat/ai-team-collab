import type { Message } from './messagesApi'

export type MessageVersion = Pick<
  Message,
  'content' | 'edited_at' | 'deleted_at'
>
export type MessageVersions = ReadonlyMap<string, MessageVersion>
export const noVersions: MessageVersions = new Map()

export function versionOf(message: Message): MessageVersion {
  return {
    content: message.content,
    edited_at: message.edited_at ?? null,
    deleted_at: message.deleted_at ?? null,
  }
}

function editTime(version: MessageVersion) {
  return version.edited_at ? Date.parse(version.edited_at) : 0
}

// Deletion is final, and among live copies the later edit wins. A stale page
// or buffered event can therefore never bring back text the user has removed.
export function isNewerVersion(next: MessageVersion, known: MessageVersion) {
  if (next.deleted_at || known.deleted_at)
    return Boolean(next.deleted_at) && !known.deleted_at
  return editTime(next) > editTime(known)
}

export function recordVersion(
  versions: MessageVersions,
  id: string,
  next: MessageVersion,
): MessageVersions {
  const known = versions.get(id)
  if (known && !isNewerVersion(next, known)) return versions
  return new Map(versions).set(id, next)
}

export function applyVersion(
  message: Message,
  known: MessageVersion | undefined,
): Message {
  if (!known || !isNewerVersion(known, versionOf(message))) return message
  return {
    ...message,
    content: known.content,
    edited_at: known.edited_at,
    deleted_at: known.deleted_at,
    highlights:
      known.content === message.content ? message.highlights : undefined,
  }
}
