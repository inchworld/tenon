/**
 * @summary 预览构建标记与宿主预览环境判断。
 * @keywords 环境 预览
 * @limit previewBuild 仅由同步预览决定；isPreview 在宿主无法识别时按正式处理。
 * @example examples/release.ts
 * @verify localhost/develop/trial/development/preview 与正式环境拒绝模拟。
 */
import { inspect } from './driver'
import { preview } from './mode'
/** Isolate test data even if the host does not permit simulation. */
export const previewBuild: boolean = preview
/** Unidentified hosts are always treated as production. */
export function isPreview() {
  if (!preview) return false
  try {
    return inspect()
  } catch {
    return false
  }
}
