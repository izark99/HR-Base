import { createContext, useContext } from 'react'
import type { Api, Me } from './api'

export interface Session { me: Me; api: Api; signOut: () => Promise<void> }
export const SessionContext = createContext<Session | null>(null)
/** null in local mode (no server): the app runs on its defaults with every right. */
export const useSession = () => useContext(SessionContext)
