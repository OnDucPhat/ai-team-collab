import { cn } from '@/lib/cn'

type ProfileAvatarProps = {
  name: string
  src?: string
  large?: boolean
  onImageError?: () => void
  onImageLoad?: () => void
}

export function ProfileAvatar({
  name,
  src,
  large = false,
  onImageError,
  onImageLoad,
}: ProfileAvatarProps) {
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-periwinkle font-display font-semibold tracking-tight text-accent-text',
        large ? 'size-24 text-3xl' : 'size-11 text-sm',
      )}
      role="img"
      aria-label={large && src ? 'Profile photo preview' : `${name}'s avatar`}
    >
      {src ? (
        <img
          src={src}
          alt=""
          onError={onImageError}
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
