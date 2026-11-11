import { Button } from '@/components/Button'
import type { Channel } from '../channelsApi'

export type ChannelJoinPromptProps = {
  channel: Channel
  pending: boolean
  error: string
  onJoin: () => void
}

export function ChannelJoinPrompt({
  channel,
  pending,
  error,
  onJoin,
}: ChannelJoinPromptProps) {
  return (
    <section
      aria-label="Join channel"
      className="mt-8 border-t border-line pt-6"
    >
      <p className="text-sm text-ink">
        Join #{channel.name} to read and send messages.
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm text-ink">
          {error}
        </p>
      )}
      <Button
        type="button"
        variant="primary"
        disabled={pending}
        className="mt-4"
        onClick={onJoin}
      >
        Join channel
      </Button>
    </section>
  )
}
