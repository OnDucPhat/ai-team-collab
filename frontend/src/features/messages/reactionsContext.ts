import { createContext } from 'react'
import type { ReactionsStore } from './reactionsStore'

export const ReactionsContext = createContext<ReactionsStore | null>(null)
