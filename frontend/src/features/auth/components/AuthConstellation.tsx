import { Icon, type IconName } from '@/components/Icon'

const nodes = [
  { id: 'members', icon: 'members', position: 'top-[2%] left-[28%]' },
  { id: 'lock', icon: 'lock', position: 'top-[13%] right-[2%]' },
  { id: 'file', icon: 'file', position: 'top-[25%] left-[1%]' },
  { id: 'search', icon: 'search', position: 'top-[36%] right-[10%]' },
  { id: 'smile', icon: 'smile', position: 'top-[46%] left-[16%]' },
  { id: 'document', icon: 'document', position: 'top-[55%] right-[1%]' },
  { id: 'inbox', icon: 'inbox', position: 'bottom-[23%] left-[2%]' },
  { id: 'check', icon: 'check', position: 'right-[24%] bottom-[14%]' },
  { id: 'attach', icon: 'attach', position: 'bottom-[2%] left-[19%]' },
  { id: 'spark', icon: 'spark', position: 'right-[1%] bottom-[1%]' },
] as const satisfies readonly {
  id: string
  icon: IconName
  position: string
}[]

export function AuthConstellation() {
  return (
    <div
      className="pointer-events-none relative hidden h-[480px] w-full text-cobalt/65 md:block"
      aria-hidden="true"
    >
      <svg
        className="absolute inset-0 size-full opacity-15"
        viewBox="0 0 240 480"
        fill="none"
      >
        <path
          d="M80 22 120 238 225 74M120 238 18 134M120 238 212 199M120 238 35 436M120 238 225 279M120 238 20 369M120 238 44 454M120 238 188 180M120 238 225 455"
          stroke="currentColor"
          strokeWidth="1"
        />
        <path
          d="M120 28v424M31 104l181 324M218 58 38 426M21 274l205-5M57 29l132 419"
          stroke="currentColor"
          strokeWidth=".7"
          strokeDasharray="3 8"
        />
      </svg>
      <span className="absolute top-1/2 left-1/2 grid size-3.5 -translate-1/2 place-items-center rounded-full bg-cobalt/65 shadow-[0_0_0_12px_rgb(49_87_213_/_0.06)]">
        <span className="size-1.5 rounded-full bg-white" />
      </span>
      {nodes.map((node) => (
        <span
          key={node.id}
          className={`absolute grid size-10 place-items-center rounded-xl border border-cobalt/10 bg-paper/65 opacity-65 ${node.position}`}
        >
          <Icon name={node.icon} />
        </span>
      ))}
    </div>
  )
}
