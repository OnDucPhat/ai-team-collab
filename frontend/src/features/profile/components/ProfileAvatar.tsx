import { useState } from 'react'
import { cn } from '@/lib/cn'

type ProfileAvatarProps = {
  name: string
  src?: string
  large?: boolean
  preview?: boolean
  onImageError?: () => void
  onImageLoad?: () => void
}

export function ProfileAvatar({
  name,
  src,
  large = false,
  preview = false,
  onImageError,
  onImageLoad,
}: ProfileAvatarProps) {
  const [failedSrc, setFailedSrc] = useState<string>()
  const showImage = src && src !== failedSrc

  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-periwinkle font-display font-semibold tracking-tight text-accent-text',
        large ? 'size-24 text-3xl' : 'size-11 text-sm',
      )}
      role="img"
      aria-label={
        large
          ? preview
            ? 'New photo preview'
            : 'Your profile photo'
          : `${name}'s avatar`
      }
    >
      {showImage ? (
        <img
          src={src}
          alt=""
          onError={() => {
            setFailedSrc(src)
            onImageError?.()
          }}
          onLoad={onImageLoad}
          className="size-full object-cover"
        />
      ) : (
        name
          .trim()
          .split(/\s+/)
          .slice(0, 2)
          .map((part) => Array.from(part)[0])
          .join('')
          .toUpperCase()
      )}
    </span>
  )
}
