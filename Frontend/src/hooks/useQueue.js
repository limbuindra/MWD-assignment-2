import { use } from 'react'
import { QueueContext } from '../context/contexts'

export const useQueue = () => use(QueueContext)
