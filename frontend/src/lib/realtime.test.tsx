import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RealtimeClient } from './realtime'

class FakeSocket {
  static instances: FakeSocket[] = []
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  sent: unknown[] = []
  constructor(public url: string) {
    FakeSocket.instances.push(this)
  }
  send(data: string) {
    this.sent.push(JSON.parse(data))
  }
  close() {
    this.readyState = 3
  }
  ready() {
    this.readyState = 1
    this.onopen?.()
    this.onmessage?.({
      data: JSON.stringify({ type: 'connection.ready', payload: {} }),
    })
  }
  drop(code = 1006) {
    this.readyState = 3
    this.onclose?.({ code })
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  FakeSocket.instances = []
  vi.stubGlobal('WebSocket', FakeSocket)
  vi.spyOn(Math, 'random').mockReturnValue(0)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('uses the current origin and rejoins the active channel after reconnect', () => {
  const onReady = vi.fn()
  const client = new RealtimeClient({ onReady })
  client.setChannel('team-channel')
  client.start()
  const first = FakeSocket.instances[0]
  expect(first.url).toBe(`${location.origin.replace(/^http/, 'ws')}/ws`)
  first.ready()
  expect(first.sent).toContainEqual({
    type: 'channel.join',
    payload: { channel_id: 'team-channel' },
  })
  first.drop()
  vi.advanceTimersByTime(1000)
  const second = FakeSocket.instances[1]
  second.ready()
  expect(second.sent).toContainEqual({
    type: 'channel.join',
    payload: { channel_id: 'team-channel' },
  })
  expect(onReady).toHaveBeenCalledTimes(2)
  client.stop()
})

it('leaves the previous channel when switching and never sends while disconnected', () => {
  const client = new RealtimeClient()
  client.start()
  client.setChannel('first')
  const socket = FakeSocket.instances[0]
  expect(socket.sent).toEqual([])
  socket.ready()
  client.setChannel('second')
  expect(socket.sent.slice(-2)).toEqual([
    { type: 'channel.leave', payload: { channel_id: 'first' } },
    { type: 'channel.join', payload: { channel_id: 'second' } },
  ])
  client.stop()
})

it.each([1008, 4401, 1009])('stops retrying a terminal close %s', (code) => {
  const client = new RealtimeClient()
  client.start()
  FakeSocket.instances[0].drop(code)
  vi.advanceTimersByTime(120000)
  expect(FakeSocket.instances).toHaveLength(1)
})

it('bounds handshake retries and cancels pending reconnects on stop', () => {
  const client = new RealtimeClient()
  client.start()
  for (let attempt = 0; attempt < 20; attempt++) {
    FakeSocket.instances.at(-1)!.drop()
    vi.advanceTimersByTime(30000)
  }
  expect(FakeSocket.instances).toHaveLength(9)
  client.stop()
  vi.advanceTimersByTime(30000)
  expect(FakeSocket.instances).toHaveLength(9)
})

it('ignores stale callbacks after stop and does not create duplicate connections', () => {
  const onEvent = vi.fn()
  const client = new RealtimeClient({ onEvent })
  client.start()
  client.start()
  expect(FakeSocket.instances).toHaveLength(1)
  const socket = FakeSocket.instances[0]
  const callback = socket.onmessage
  client.stop()
  callback?.({ data: '{"type":"message.created","payload":{}}' })
  socket.drop()
  vi.advanceTimersByTime(120000)
  expect(onEvent).not.toHaveBeenCalled()
  expect(FakeSocket.instances).toHaveLength(1)
})

it('retries a stalled handshake and a connection that stops answering heartbeat', () => {
  const client = new RealtimeClient()
  client.start()
  vi.advanceTimersByTime(10500)
  expect(FakeSocket.instances).toHaveLength(2)
  const socket = FakeSocket.instances[1]
  socket.ready()
  vi.advanceTimersByTime(20000)
  expect(socket.sent.at(-1)).toEqual({ type: 'ping', payload: {} })
  vi.advanceTimersByTime(20500)
  expect(FakeSocket.instances).toHaveLength(3)
  client.stop()
})

it('ignores malformed events and forwards valid events only after ready', () => {
  const onEvent = vi.fn()
  const client = new RealtimeClient({ onEvent })
  client.start()
  const socket = FakeSocket.instances[0]
  socket.onmessage?.({ data: '{"type":"message.created","payload":{}}' })
  socket.ready()
  for (const data of ['bad json', 'null', '{"type":"bad","payload":[]}']) {
    socket.onmessage?.({ data })
  }
  expect(onEvent).not.toHaveBeenCalled()
  socket.onmessage?.({
    data: '{"type":"message.created","payload":{"id":"one"}}',
  })
  expect(onEvent).toHaveBeenCalledWith({
    type: 'message.created',
    payload: { id: 'one' },
  })
  client.stop()
})

it('signals typing only for the joined channel while connected', () => {
  const client = new RealtimeClient()
  client.start()
  const socket = FakeSocket.instances[0]
  client.setTyping(true)
  socket.ready()
  client.setTyping(true)
  expect(socket.sent).toEqual([])
  client.setChannel('team-channel')
  client.setTyping(true)
  client.setTyping(false)
  expect(socket.sent.slice(-2)).toEqual([
    { type: 'typing.start', payload: { channel_id: 'team-channel' } },
    { type: 'typing.stop', payload: { channel_id: 'team-channel' } },
  ])
  client.stop()
})
