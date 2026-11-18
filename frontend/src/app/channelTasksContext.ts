import { createContext } from 'react'

export const ChannelTasksContext = createContext({
  revision: 0,
  created: () => {},
})
