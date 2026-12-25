// Node server only. Pass trusted server configuration separately from the client body.
async function exchange({ appid, secret }, { code }, request = fetch) {
  if (!appid || !secret) throw Error('Missing server configuration')
  const valid = (v) => typeof v === 'string' && v.length > 0 && v.length <= 1024
  if (!valid(code)) throw Error('Missing login code')
  const url = new URL('https://api.weixin.qq.com/sns/jscode2session')
  url.search = new URLSearchParams({
    appid,
    secret,
    js_code: code,
    grant_type: 'authorization_code',
  }).toString()

  try {
    const response = await request(url, {
      headers: { 'content-type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok) throw Error()
    const result = await response.json()
    if (result.errcode) throw Error()

    if (!valid(result.openid)) throw Error()
    return { id: result.openid, anonymous: false }
  } catch {
    // Raw network errors can contain the request URL and credentials.
    throw Error('Login exchange failed')
  }
}
module.exports = { exchange }
