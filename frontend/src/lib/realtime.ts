export type RealtimeEvent = {
  type: string
  payload: Record<string, unknown>
}

export type RealtimeOptions = {
  onEvent?: (event: RealtimeEvent) => void
  // Reload authoritative data here: the transport does not replay missed events.
  onReady?: () => void
  onState?: (
    state: 'connecting' | 'connected' | 'reconnecting' | 'closed',
  ) => void
}

const terminalCodes = new Set([1000, 1003, 1008, 1009, 4401])

export class RealtimeClient {
  private socket: WebSocket | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private deadline: ReturnType<typeof setTimeout> | undefined
  private heartbeat: ReturnType<typeof setInterval> | undefined
  private stopped = true
  private ready = false
  private attempts = 0
  private channel: string | null = null
  private awaitingPong = false

  constructor(private options: RealtimeOptions = {}) {}

  start() {
    if (!this.stopped) return
    this.stopped = false
    this.attempts = 0
    this.connect()
  }

  stop() {
    this.stopped = true
    clearTimeout(this.timer)
    this.disposeSocket()
    this.options.onState?.('closed')
  }

  setChannel(channel: string | null) {
    if (channel === this.channel) return
    if (this.channel) this.send('channel.leave', { channel_id: this.channel })
    this.channel = channel
    if (channel) this.send('channel.join', { channel_id: channel })
  }

  setTyping(active: boolean) {
    if (this.channel)
      this.send(active ? 'typing.start' : 'typing.stop', {
        channel_id: this.channel,
      })
  }

  private send(type: string, payload: Record<string, unknown>) {
    if (this.ready && this.socket?.readyState === 1)
      this.socket.send(JSON.stringify({ type, payload }))
  }

  private disposeSocket() {
    clearTimeout(this.deadline)
    clearInterval(this.heartbeat)
    this.ready = false
    this.awaitingPong = false
    const socket = this.socket
    this.socket = null
    if (socket) {
      socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null
      socket.close(1000)
    }
  }

  private retry(code: number) {
    this.disposeSocket()
    if (this.stopped) return
    if (terminalCodes.has(code) || this.attempts >= 8) {
      this.stopped = true
      this.options.onState?.('closed')
      return
    }
    const delay = Math.min(30000, 1000 * 2 ** this.attempts++)
    this.options.onState?.('reconnecting')
    this.timer = setTimeout(
      () => this.connect(),
      delay * (0.5 + Math.random() * 0.5),
    )
  }

  private connect() {
    if (this.stopped) return
    this.options.onState?.(this.attempts ? 'reconnecting' : 'connecting')
    const url = new URL('/ws', window.location.origin)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    let socket: WebSocket
    try {
      socket = new WebSocket(url.toString())
    } catch {
      this.retry(1006)
      return
    }
    this.socket = socket
    const current = () => !this.stopped && this.socket === socket
    this.deadline = setTimeout(() => {
      if (current()) this.retry(1006)
    }, 10000)
    socket.onclose = (event) => {
      if (current()) this.retry(event.code)
    }
    socket.onerror = () => {
      if (current()) this.retry(1006)
    }
    socket.onmessage = (message) => {
      if (
        !current() ||
        typeof message.data !== 'string' ||
        message.data.length > 65536
      )
        return
      let event: RealtimeEvent
      try {
        const value: unknown = JSON.parse(message.data)
        if (
          !value ||
          typeof value !== 'object' ||
          !('type' in value) ||
          typeof value.type !== 'string' ||
          !('payload' in value) ||
          !value.payload ||
          typeof value.payload !== 'object' ||
          Array.isArray(value.payload)
        )
          return
        event = value as RealtimeEvent
      } catch {
        return
      }
      if (event.type === 'connection.ready') {
        if (this.ready) return
        clearTimeout(this.deadline)
        this.ready = true
        this.attempts = 0
        this.options.onState?.('connected')
        if (this.channel)
          this.send('channel.join', { channel_id: this.channel })
        this.heartbeat = setInterval(() => {
          if (!current()) return
          if (this.awaitingPong) {
            this.retry(1006)
            return
          }
          this.awaitingPong = true
          this.send('ping', {})
        }, 20000)
        this.options.onReady?.()
      } else if (event.type === 'pong') {
        this.awaitingPong = false
      } else if (this.ready) {
        this.options.onEvent?.(event)
      }
    }
  }
}
