import type { UpdateManager } from './index'
declare const tt: { getUpdateManager?(): UpdateManager }
export const manager = () => (typeof tt !== 'undefined' ? tt.getUpdateManager?.() : undefined)
