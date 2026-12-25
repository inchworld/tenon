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
