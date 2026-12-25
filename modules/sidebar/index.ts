import { check, navigate } from './driver'
import { currentEntry, type Entry } from '../launch/index'
/** Navigation by itself never proves re-entry. */
export const fromSidebar = (entry: Entry = currentEntry()) =>
  entry.launch_from === 'homepage' && entry.location === 'sidebar_card'
export const hasSidebar: () => Promise<boolean> = check
export const openSidebar: () => Promise<void> = navigate
