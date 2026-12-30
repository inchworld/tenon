/**
 * @summary 获取登录临时凭证。
 * @keywords 登录 授权 凭证
 * @support web unsupported 登录返回 unsupported
 * @limit 凭证仅交给可信服务端换取会话，禁止日志或持久化。
 * @example examples/release.ts
 * @verify 登录 code/anonymousCode、失败和空凭证。
 */
import { request } from './driver'
export interface Credentials {
  code?: string
  anonymousCode?: string
}
/** Exchange with a trusted server. Never persist or log codes. */
export async function login(force = false): Promise<Credentials> {
  const { code, anonymousCode } = await request(force)
  if (!code && !anonymousCode) throw Error('Missing login code')
  return { code, anonymousCode }
}
