import type { ReactNode } from 'react'

const dot = (cx: number, cy: number) => (
  <circle cx={cx} cy={cy} r="1" fill="currentColor" stroke="none" />
)

const iconPaths = {
  back: (
    <>
      <path d="m11.5 4.5-5.5 5.5 5.5 5.5" />
      <path d="M6.5 10H17" />
    </>
  ),
  forward: (
    <>
      <path d="m8.5 4.5 5.5 5.5-5.5 5.5" />
      <path d="M13.5 10H3" />
    </>
  ),
  reload: (
    <>
      <path d="M16.5 8.2A6.7 6.7 0 1 0 17 11" />
      <path d="M16.5 3.8v4.5H12" />
    </>
  ),
  lock: (
    <>
      <rect x="5.5" y="9" width="9" height="7" rx="1.4" />
      <path d="M7.5 9V6.5a2.5 2.5 0 0 1 5 0V9" />
    </>
  ),
  close: <path d="M5 5l10 10M15 5 5 15" />,
  plus: <path d="M10 4v12M4 10h12" />,
  menu: (
    <>
      {dot(10, 4.5)}
      {dot(10, 10)}
      {dot(10, 15.5)}
    </>
  ),
  more: (
    <>
      {dot(4.5, 10)}
      {dot(10, 10)}
      {dot(15.5, 10)}
    </>
  ),
  chevron: <path d="m6 8 4 4 4-4" />,
  search: (
    <>
      <circle cx="8.8" cy="8.8" r="5.3" />
      <path d="m12.8 12.8 3.7 3.7" />
    </>
  ),
  inbox: (
    <>
      <path d="M3.5 11 5.6 4.5h8.8l2.1 6.5v3.5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z" />
      <path d="M3.5 11h3.8l1 2h3.4l1-2h3.8" />
    </>
  ),
  smile: (
    <>
      <circle cx="10" cy="10" r="6.8" />
      <path d="M7.2 11.6a3.3 3.3 0 0 0 5.6 0" />
      {dot(7.6, 8)}
      {dot(12.4, 8)}
    </>
  ),
  attach: (
    <path d="m15.8 9.4-5.9 5.9a3.6 3.6 0 0 1-5.1-5.1l6.2-6.2a2.4 2.4 0 0 1 3.4 3.4l-6.1 6.1a1.2 1.2 0 0 1-1.7-1.7l5.6-5.6" />
  ),
  send: <path d="M16.5 10 4 4.2l2.3 5.8L4 15.8z" fill="currentColor" />,
  members: (
    <>
      <circle cx="7.5" cy="7" r="2.7" />
      <path d="M2.8 16a4.7 4.7 0 0 1 9.4 0" />
      <path d="M12.6 4.6a2.6 2.6 0 0 1 0 4.9M14.3 11.6a4.7 4.7 0 0 1 2.9 4.4" />
    </>
  ),
  file: (
    <>
      <path d="M5.5 2.8h6l3.8 3.8v9.4a1.2 1.2 0 0 1-1.2 1.2H5.5a1.2 1.2 0 0 1-1.2-1.2V4a1.2 1.2 0 0 1 1.2-1.2z" />
      <path d="M11.3 2.8v4h4" />
    </>
  ),
  document: (
    <>
      <rect x="4" y="3" width="12" height="14" rx="1.6" />
      <path d="M7 7h6M7 10h6M7 13h3.5" />
    </>
  ),
  check: <path d="m4.8 10.4 3.3 3.3 7.1-7.4" />,
  spark: (
    <path
      d="M10 2.5c.5 4.2 3.3 7 7.5 7.5-4.2.5-7 3.3-7.5 7.5-.5-4.2-3.3-7-7.5-7.5 4.2-.5 7-3.3 7.5-7.5z"
      fill="currentColor"
    />
  ),
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof iconPaths

type IconProps = {
  name: IconName
}

export function Icon({ name }: IconProps) {
  return (
    <svg
      className="block size-[1.2em] flex-none"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {iconPaths[name]}
    </svg>
  )
}
