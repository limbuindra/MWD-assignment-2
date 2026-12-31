import { use } from 'react'
import { AuthContext } from '../context/contexts'

export const useAuth = () => use(AuthContext)
