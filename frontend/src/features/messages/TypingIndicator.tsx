export type TypingIndicatorProps = { names: readonly string[] }

function describe(names: readonly string[]) {
  if (names.length === 0) return ''
  if (names.length === 1) return `${names[0]} is typing…`
  if (names.length === 2) return `${names[0]} and ${names[1]} are typing…`
  return 'Several people are typing…'
}

export function TypingIndicator({ names }: TypingIndicatorProps) {
  return (
    <p
      role="status"
      aria-label="Typing activity"
      className="min-h-5 truncate text-xs text-muted"
    >
      {describe(names)}
    </p>
  )
}
