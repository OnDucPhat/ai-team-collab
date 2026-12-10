import { cn } from '@/lib/cn'

type Point = readonly [number, number]
type Pair = readonly [left: readonly Point[], right: readonly Point[]]
type Piece = { box: string; viewBox: string; ribbons: Pair; narrow?: Pair }

function smoothPath(points: readonly Point[]) {
  const [first] = points
  const segments = points.slice(1).map((end, index) => {
    const start = points[index]
    const before = points[Math.max(index - 1, 0)]
    const after = points[Math.min(index + 2, points.length - 1)]
    const controlOne = [
      start[0] + (end[0] - before[0]) / 6,
      start[1] + (end[1] - before[1]) / 6,
    ]
    const controlTwo = [
      end[0] - (after[0] - start[0]) / 6,
      end[1] - (after[1] - start[1]) / 6,
    ]

    return `C ${controlOne.map(Math.round).join(' ')} ${controlTwo.map(Math.round).join(' ')} ${end.join(' ')}`
  })

  return `M ${first.join(' ')} ${segments.join(' ')}`
}

const mirror = (points: readonly Point[]) =>
  points.map(([x, y]) => [1440 - x, y] as const)

const cardRibbon = [
  [-700, 20],
  [-250, 45],
  [60, 65],
  [500, 105],
  [900, 140],
  [1160, 158],
  [1440, 168],
  [1760, 176],
] as const

// Each viewBox maps onto the box that its piece's classes set, so every piece moves with the
// element it decorates when text wraps or the 100dvh hero resizes.
const pieces = {
  hero: {
    box: 'top-[-320px] left-[calc(50%_-_50vw)] h-[480px] w-screen',
    viewBox: '0 0 1440 480',
    ribbons: [
      [
        [-180, 10],
        [40, 130],
        [150, 260],
        [270, 350],
        [400, 395],
        [480, 440],
        [530, 500],
        [545, 600],
      ],
      [
        [1640, 50],
        [1400, 160],
        [1290, 290],
        [1170, 370],
        [1040, 405],
        [960, 445],
        [910, 500],
        [895, 600],
      ],
    ],
    narrow: [
      [
        [-220, 60],
        [60, 170],
        [260, 270],
        [430, 350],
        [560, 430],
        [620, 520],
      ],
      mirror([
        [-220, 90],
        [60, 190],
        [260, 280],
        [430, 355],
        [560, 430],
        [620, 520],
      ]),
    ],
  },
  card: {
    box: 'top-[calc(100%_-_140px)] left-[calc(50%_-_50vw)] h-[204px] w-screen md:hidden',
    viewBox: '0 0 1440 204',
    ribbons: [cardRibbon, mirror(cardRibbon)],
  },
  // Thousandths of the content width on both axes, so the lanes beside the heading and between
  // the previews scale with the content, not the viewport.
  product: {
    box: 'top-0 -left-full hidden h-full w-[300%] overflow-visible [clip-path:inset(0_0_-300px)] md:block',
    viewBox: '-1000 0 3000 1930',
    ribbons: [
      [
        [790, -90],
        [820, 0],
        [960, 90],
        [978, 200],
        [960, 300],
        [760, 480],
        [630, 680],
        [450, 860],
        [390, 1050],
        [470, 1260],
        [600, 1390],
        [760, 1620],
        [880, 1790],
        [1000, 1850],
        [1150, 1920],
        [1400, 2010],
        [1800, 2100],
      ],
      [
        [1900, 200],
        [1180, 330],
        [900, 470],
        [520, 690],
        [370, 850],
        [330, 1060],
        [400, 1260],
        [520, 1390],
        [690, 1620],
        [800, 1800],
        [940, 1870],
        [1120, 1940],
        [1400, 2020],
        [1800, 2100],
      ],
    ],
  },
  close: {
    box: 'inset-x-0 bottom-0 h-[300px] w-full',
    viewBox: '0 0 1440 300',
    ribbons: [
      [
        [1640, -20],
        [1320, 90],
        [900, 170],
        [400, 240],
        [-100, 300],
        [-320, 330],
      ],
      [
        [1660, 90],
        [1340, 180],
        [900, 245],
        [400, 290],
        [0, 330],
        [-200, 350],
      ],
    ],
  },
} satisfies Record<string, Piece>

type RibbonsProps = {
  pair: Pair
  layout?: 'wide' | 'narrow'
}

function Ribbons({ pair, layout }: RibbonsProps) {
  const ribbon = cn(
    'fill-none stroke-[38px] [vector-effect:non-scaling-stroke] sm:stroke-[clamp(60px,6vw,90px)]',
    layout === 'wide' && 'hidden md:inline',
    layout === 'narrow' && 'md:hidden',
  )

  return (
    <>
      <path className={cn(ribbon, 'stroke-cobalt')} d={smoothPath(pair[0])} />
      <path
        className={cn(ribbon, 'stroke-periwinkle')}
        d={smoothPath(pair[1])}
      />
    </>
  )
}

type PageRibbonsProps = {
  piece: keyof typeof pieces
  className?: string
}

export function PageRibbons({ piece, className }: PageRibbonsProps) {
  const { box, viewBox, ribbons, narrow }: Piece = pieces[piece]

  return (
    <svg
      className={cn(
        'pointer-events-none absolute -z-1 overflow-hidden',
        box,
        className,
      )}
      viewBox={viewBox}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <Ribbons pair={ribbons} layout={narrow && 'wide'} />
      {narrow && <Ribbons pair={narrow} layout="narrow" />}
    </svg>
  )
}
