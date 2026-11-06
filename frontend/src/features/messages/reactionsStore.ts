import { MessageRequestError } from './messagesApi'
import {
  listReactions,
  setReaction,
  listReactors,
  type ReactionSummary,
  ReactionRequestError,
} from './reactionsApi'

type Intent = { emoji: string; active: boolean }
type ReactionState = {
  reactions: ReactionSummary[]
  loading: boolean
  pending: boolean
  error: string
  retry?: Intent
  revision: number
  addBlockedUntil: number
}
const empty: ReactionState = {
  reactions: [],
  loading: true,
  pending: false,
  error: '',
  revision: 0,
  addBlockedUntil: 0,
}

export class ReactionsStore {
  private states = new Map<string, ReactionState>()
  private watchers = new Map<string, number>()
  private epochs = new Map<string, number>()
  private dirty = new Set<string>()
  private listeners = new Set<() => void>()
  private requests = new Set<AbortController>()
  private timer: ReturnType<typeof setTimeout> | undefined
  private cooldowns = new Map<string, ReturnType<typeof setTimeout>>()
  private running = false
  private onRevoke = () => {}

  constructor(
    private workspaceId: string,
    private channelId: string,
  ) {}

  start(onRevoke: () => void) {
    this.running = true
    this.onRevoke = onRevoke
    this.invalidate()
  }
  dispose() {
    this.running = false
    clearTimeout(this.timer)
    for (const timer of this.cooldowns.values()) clearTimeout(timer)
    this.cooldowns.clear()
    this.timer = undefined
    for (const request of this.requests) request.abort()
    this.requests.clear()
    this.states.clear()
    this.dirty.clear()
    this.epochs.clear()
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  get(id: string) {
    return this.states.get(id) ?? empty
  }
  private update(id: string, value: Partial<ReactionState>) {
    this.states.set(id, { ...this.get(id), ...value })
    this.listeners.forEach((listener) => listener())
  }
  watch(id: string) {
    const first = !this.watchers.has(id)
    this.watchers.set(id, (this.watchers.get(id) ?? 0) + 1)
    if (first) this.invalidate(id)
    return () => {
      const count = (this.watchers.get(id) ?? 1) - 1
      if (count) this.watchers.set(id, count)
      else {
        this.watchers.delete(id)
        this.dirty.delete(id)
      }
    }
  }
  invalidate(id?: string) {
    for (const key of id ? [id] : this.watchers.keys()) {
      if (!this.watchers.has(key)) continue
      this.epochs.set(key, (this.epochs.get(key) ?? 0) + 1)
      this.dirty.add(key)
      this.update(key, { revision: this.get(key).revision + 1 })
    }
    if (this.timer === undefined)
      this.timer = setTimeout(() => {
        this.timer = undefined
        void this.flush()
      }, 0)
  }
  refresh(id: string) {
    this.update(id, { error: '' })
    this.invalidate(id)
  }
  private revoked(reason: unknown) {
    if (
      reason instanceof MessageRequestError &&
      [401, 404].includes(reason.status)
    ) {
      this.onRevoke()
      return true
    }
    return false
  }
  private async flush() {
    if (!this.running) return
    const ids = [...this.dirty].filter(
      (id) => this.watchers.has(id) && !this.get(id).pending,
    )
    for (let offset = 0; offset < ids.length; offset += 100) {
      if (!this.running) return
      const batch = ids.slice(offset, offset + 100)
      const epochs = new Map(batch.map((id) => [id, this.epochs.get(id)]))
      batch.forEach((id) => this.dirty.delete(id))
      const request = new AbortController()
      this.requests.add(request)
      try {
        const result = await listReactions(
          this.workspaceId,
          this.channelId,
          batch,
          request.signal,
        )
        if (request.signal.aborted || !this.running) continue
        for (const snapshot of result) {
          const id = snapshot.message_id
          if (this.epochs.get(id) !== epochs.get(id) || this.get(id).pending)
            continue
          this.update(id, {
            reactions: snapshot.reactions,
            loading: false,
            error: this.get(id).error.startsWith('We could not load reactions.')
              ? ''
              : this.get(id).error,
          })
        }
      } catch (reason) {
        if (request.signal.aborted || !this.running) continue
        if (this.revoked(reason)) return
        for (const id of batch)
          if (this.epochs.get(id) === epochs.get(id))
            this.update(id, {
              error: 'We could not load reactions. Refresh reactions to retry.',
            })
      } finally {
        this.requests.delete(request)
      }
    }
  }
  async set(id: string, emoji: string, active: boolean) {
    const previous = this.get(id)
    if (!this.running || previous.pending || previous.loading) return
    if (active && previous.addBlockedUntil > Date.now()) return
    const intent = { emoji, active }
    const old = previous.reactions.find((r) => r.emoji === emoji)
    const count =
      (old?.count ?? 0) + (active ? 1 : 0) - (old?.reacted_by_me ? 1 : 0)
    const reactions = previous.reactions.filter((r) => r.emoji !== emoji)
    if (count > 0) reactions.push({ emoji, count, reacted_by_me: active })
    this.epochs.set(id, (this.epochs.get(id) ?? 0) + 1)
    this.update(id, { reactions, pending: true, error: '', retry: undefined })
    const request = new AbortController()
    this.requests.add(request)
    try {
      const result = await setReaction(
        this.workspaceId,
        this.channelId,
        id,
        emoji,
        active,
        request.signal,
      )
      if (request.signal.aborted || !this.running) return
      this.update(id, { reactions: result.reactions, pending: false })
    } catch (reason) {
      if (request.signal.aborted || !this.running) return
      if (this.revoked(reason)) return
      const uncertain =
        !(reason instanceof MessageRequestError) || reason.status >= 500
      const capped =
        reason instanceof ReactionRequestError &&
        reason.status === 409 &&
        reason.code === 'reaction_limit_reached'
      const throttled =
        reason instanceof ReactionRequestError &&
        reason.status === 429 &&
        reason.code === 'reaction_rate_limited'
      if (throttled) {
        const until = Date.now() + reason.retryAfter * 1000
        this.update(id, { addBlockedUntil: until })
        clearTimeout(this.cooldowns.get(id))
        this.cooldowns.set(
          id,
          setTimeout(() => {
            this.cooldowns.delete(id)
            if (this.running) this.update(id, { addBlockedUntil: 0 })
          }, reason.retryAfter * 1000),
        )
      }
      this.update(id, {
        reactions: previous.reactions,
        pending: false,
        retry: uncertain ? intent : undefined,
        error: capped
          ? 'You can use up to 20 emoji on one message. Remove a reaction before adding another.'
          : throttled
            ? `Wait ${reason.retryAfter} seconds before adding another reaction. You can still remove reactions.`
            : uncertain
              ? 'We could not confirm the reaction. Retry the same change safely.'
              : 'We could not update the reaction. Please try again.',
      })
    } finally {
      this.requests.delete(request)
      if (!request.signal.aborted && this.running) this.invalidate(id)
    }
  }
  async users(id: string, emoji: string, signal: AbortSignal, after?: string) {
    const request = new AbortController()
    this.requests.add(request)
    const abort = () => request.abort()
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted || !this.running) request.abort()
    try {
      return await listReactors(
        this.workspaceId,
        this.channelId,
        id,
        emoji,
        request.signal,
        after,
      )
    } catch (reason) {
      if (!request.signal.aborted) this.revoked(reason)
      throw reason
    } finally {
      signal.removeEventListener('abort', abort)
      this.requests.delete(request)
    }
  }
}
