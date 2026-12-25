import { invoke, type Callbacks } from '../bridge/index'
declare const tt: {
  checkScene?(o: { scene: string } & Callbacks<{ isExist: boolean }>): void
  navigateToScene?(o: { scene: string } & Callbacks<void>): void
}
export async function check() {
  if (typeof tt === 'undefined' || !tt.checkScene) return false
  const result = await invoke<{ isExist: boolean }>((cb) => tt.checkScene!({ ...cb, scene: 'sidebar' }))
  return result.isExist === true
}
export function navigate() {
  return invoke<void>(
    typeof tt !== 'undefined' && tt.navigateToScene
      ? (cb) => tt.navigateToScene!({ ...cb, scene: 'sidebar' })
      : undefined,
  )
}
