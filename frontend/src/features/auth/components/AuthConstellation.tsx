import { Icon, type IconName } from '@/components/Icon'

const nodes = [
  { icon: 'members', position: 'top-[8%] left-[5%]' },
  { icon: 'file', position: 'top-[26%] right-[3%]' },
  { icon: 'smile', position: 'top-[45%] left-[12%]' },
  { icon: 'document', position: 'top-[55%] right-[8%]' },
  { icon: 'check', position: 'bottom-[13%] left-[19%]' },
  { icon: 'spark', position: 'right-[1%] bottom-[2%]' },
] as const satisfies readonly { icon: IconName; position: string }[]

export function AuthConstellation() {
  return (
    <div
      className="pointer-events-none relative hidden h-[390px] w-full text-cobalt md:block"
      aria-hidden="true"
    >
      <svg
        className="absolute inset-0 size-full opacity-25"
        viewBox="0 0 220 390"
        fill="none"
      >
        <path
          d="M20 44 112 190 205 112M112 190 36 326M112 190l82 158M112 190l72 63M112 190 31 219"
          stroke="currentColor"
          strokeWidth="1"
        />
        <path
          d="M112 70v240M55 110l116 190M178 53 42 300"
          stroke="currentColor"
          strokeWidth=".7"
          strokeDasharray="3 8"
        />
      </svg>
      <span className="absolute top-1/2 left-1/2 grid size-4 -translate-1/2 place-items-center rounded-full bg-cobalt shadow-[0_0_0_9px_rgb(49_87_213_/_0.1)]">
        <span className="size-1.5 rounded-full bg-white" />
      </span>
      {nodes.map((node) => (
        <span
          key={node.icon}
          className={`absolute grid size-11 place-items-center rounded-xl border border-cobalt/20 bg-paper/90 shadow-sm ${node.position}`}
        >
          <Icon name={node.icon} />
        </span>
      ))}
    </div>
  )
}
