import EmojiPicker from 'emoji-picker-react'

export type ReactionPickerProps = {
  onSelect: (emoji: string) => void
}

export function ReactionPicker({ onSelect }: ReactionPickerProps) {
  return (
    <EmojiPicker
      emojiStyle="native"
      emojiVersion="16.0"
      theme="auto"
      width="100%"
      height={380}
      previewConfig={{ showPreview: false }}
      onEmojiClick={(value) => onSelect(value.emoji)}
    />
  )
}
