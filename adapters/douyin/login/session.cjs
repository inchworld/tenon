// Node server only. Pass trusted server configuration separately from the client body.
async function exchange({ appid, secret }, { code, anonymousCode }, request = fetch) {
  if (!appid || !secret) throw Error('Missing server configuration')
  const valid = (v) => typeof v === 'string' && v.length > 0 && v.length <= 1024
  if (!valid(code) && !valid(anonymousCode)) throw Error('Missing login code')
  const url = new URL('https://minigame.zijieapi.com/mgplatform/api/apps/jscode2session')
  url.search = new URLSearchParams({ appid, secret }).toString()
  if (valid(code)) url.searchParams.set('code', code)
  if (valid(anonymousCode)) url.searchParams.set('anonymous_code', anonymousCode)
  try {
    const response = await request(url, {
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) throw Error()
    const result = await response.json()
    if (result.error !== 0 || result.errcode) throw Error()
    if (!valid(code) && valid(result.anonymous_openid))
      return { id: result.anonymous_openid, anonymous: true }
    if (!valid(code)) throw Error()
    if (!valid(result.openid)) throw Error()
    return { id: result.openid, anonymous: false }
  } catch {
    // Raw network errors can contain the request URL and credentials.
    throw Error('Login exchange failed')
  }
}
module.exports = { exchange }
