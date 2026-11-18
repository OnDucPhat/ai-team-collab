import { useEffect, useRef, useState } from 'react'
import {
  listMentionMembers,
  type MentionMember,
  type MessageMention,
} from './messagesApi'

type MentionQuery = { start: number; end: number; text: string }

export function useMentions(
  workspaceId: string | undefined,
  channelId: string | undefined,
  draft: string,
  onDraft: (value: string) => void,
  enabled: boolean,
) {
  const ranges = useRef<{ content: string; mentions: MessageMention[] }>({
    content: '',
    mentions: [],
  })
  const [query, setQuery] = useState<MentionQuery | null>(null)
  const [result, setResult] = useState<{
    query: MentionQuery
    items: MentionMember[]
    failed: boolean
  } | null>(null)
  const [active, setActive] = useState(0)
  const visible = enabled && query !== null && query.end <= draft.length
  useEffect(() => {
    if (!visible || !workspaceId || !channelId || !query) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      void listMentionMembers(
        workspaceId,
        channelId,
        query.text,
        controller.signal,
      ).then(
        (items) => {
          if (!controller.signal.aborted)
            setResult({ query, items, failed: false })
        },
        () => {
          if (!controller.signal.aborted)
            setResult({ query, items: [], failed: true })
        },
      )
    }, 150)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [workspaceId, channelId, query, visible])

  function locate(value: string, caret: number) {
    const match = /(?:^|\s)@([^\s@]*)$/.exec(value.slice(0, caret))
    setQuery(
      match
        ? { start: caret - match[1].length - 1, end: caret, text: match[1] }
        : null,
    )
    setActive(0)
  }
  function change(value: string, caret: number) {
    const old = draft
    let start = 0
    while (
      start < old.length &&
      start < value.length &&
      old[start] === value[start]
    )
      start++
    let end = old.length,
      newEnd = value.length
    while (
      end > start &&
      newEnd > start &&
      old[end - 1] === value[newEnd - 1]
    ) {
      end--
      newEnd--
    }
    const delta = value.length - old.length
    const mentions =
      ranges.current.content === old ? ranges.current.mentions : []
    ranges.current = {
      content: value,
      mentions: mentions.flatMap((mention) =>
        mention.end === start &&
        start === end &&
        /[\p{L}\p{N}_]/u.test(value.slice(start, newEnd))
          ? []
          : mention.end <= start
            ? [mention]
            : mention.start >= end
              ? [
                  {
                    ...mention,
                    start: mention.start + delta,
                    end: mention.end + delta,
                  },
                ]
              : [],
      ),
    }
    onDraft(value)
    locate(value, caret)
  }
  function select(member: MentionMember): number | undefined {
    if (!query) return
    const text = `@${member.display_name}`
    const value =
      draft.slice(0, query.start) + text + ' ' + draft.slice(query.end)
    const existing =
      ranges.current.content === draft ? ranges.current.mentions : []
    const delta = text.length + 1 - (query.end - query.start)
    ranges.current = {
      content: value,
      mentions: [
        ...existing.filter((m) => m.end <= query.start),
        {
          user_id: member.id,
          start: query.start,
          end: query.start + text.length,
        },
        ...existing
          .filter((m) => m.start >= query.end)
          .map((m) => ({ ...m, start: m.start + delta, end: m.end + delta })),
      ],
    }
    onDraft(value)
    setQuery(null)
    return query.start + text.length + 1
  }
  function serialize(): MessageMention[] {
    return ranges.current.content !== draft
      ? []
      : ranges.current.mentions.map((m) => ({
          ...m,
          start: [...draft.slice(0, m.start)].length,
          end: [...draft.slice(0, m.end)].length,
        }))
  }
  const current = visible && result?.query === query ? result : null
  return {
    visible,
    items: current?.items ?? [],
    failed: current?.failed ?? false,
    loading: visible && !current,
    active,
    setActive,
    change,
    locate,
    select,
    serialize,
    close: () => setQuery(null),
  }
}
