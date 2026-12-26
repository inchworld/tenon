// Runs exclusively in the WeChat open data domain. Never forward rows or identifiers.
function bindRank(wx, fixedSize, paint) {
  let request = 0,
    current,
    key
  wx.onMessage((message) => {
    if (message.type !== 'tenon-rank') return
    if (message.action) {
      if (key !== message.key) return
      if (message.action === 'hide') {
        request++
        current = key = undefined
        paint({ state: 'hidden' })
      } else if (message.action === 'page') current?.(message.delta)
      return
    }
    const ticket = ++request
    key = message.key
    current = undefined
    const size = fixedSize || message.pageSize || 10
    const suffix = message.suffix || ''
    const title = message.title
    let page = 0,
      rows,
      identity
    paint({ state: 'loading' })
    function draw(delta = 0) {
      if (ticket !== request || !rows) return
      const pages = Math.ceil(rows.length / size)
      page = Math.max(0, Math.min(pages - 1, page + delta))
      const self = identity && (rows.find((row) => row.isSelf) || { avatarUrl: identity.avatarUrl })
      paint({
        state: rows.length ? 'ready' : 'empty',
        title,
        suffix,
        rows: rows.slice(page * size, (page + 1) * size),
        self,
        page,
        pages,
      })
    }
    function identify() {
      const id = identity?.openId ?? identity?.openid
      if (id && rows) for (const row of rows) row.isSelf = row.id === id
      draw()
    }
    if (wx.getUserInfo)
      try {
        wx.getUserInfo({
          openIdList: ['selfOpenId'],
          success({ data }) {
            if (ticket !== request) return
            identity = data?.[0]
            identify()
          },
          fail() {},
        })
      } catch {
        /* Names and scores remain usable without a self row. */
      }
    function fail() {
      if (ticket === request) paint({ state: 'error' })
    }
    try {
      wx.getFriendCloudStorage({
        keyList: [key],
        success({ data }) {
          if (ticket !== request) return
          rows = []
          for (const user of data) {
            try {
              const entry = user.KVDataList.find((item) => item.key === key)
              const score = JSON.parse(entry.value).wxgame.score
              if (Number.isSafeInteger(score) && score >= 0)
                rows.push({
                  id: user.openid ?? user.openId,
                  name: user.nickname,
                  avatarUrl: user.avatarUrl,
                  score,
                  isSelf: false,
                })
            } catch {
              /* Skip missing or malformed scores. */
            }
          }
          rows.sort((a, b) => b.score - a.score).forEach((row, i) => (row.rank = i + 1))
          current = draw
          identify()
        },
        fail,
      })
    } catch {
      fail()
    }
  })
}
if (typeof module !== 'undefined') module.exports = bindRank
