import type { UpdateManager } from './index'
declare const wx: { getUpdateManager?(): UpdateManager }
export const manager = () => (typeof wx !== 'undefined' ? wx.getUpdateManager?.() : undefined)
