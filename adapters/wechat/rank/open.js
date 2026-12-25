// Runs only in the open data domain. No friend identifiers leave this canvas.
let request = 0
wx.onMessage((message) => {
  if (message.type !== 'tenon-rank') return
  const ticket = ++request
  const canvas = wx.getSharedCanvas()
  const { width, height } = canvas
  const ctx = canvas.getContext('2d')
  const size = Math.min(width / 18, height / 16)
  const { key, title } = message
  function clear(label) {
    ctx.clearRect(0, 0, width, height)
    ctx.font = size + 'px sans-serif'
    ctx.fillStyle = '#ffffff'
    ctx.textAlign = 'center'
    ctx.fillText(label, width / 2, size * 1.2)
  }
  clear('…')
  wx.getFriendCloudStorage({
    keyList: [key],
    success({ data }) {
      if (ticket !== request) return
      const rows = []
      for (const user of data) {
        const entry = user.KVDataList.find((item) => item.key === key)
        if (!entry) continue
        try {
          const score = JSON.parse(entry.value).wxgame.score
          if (Number.isFinite(score)) rows.push({ name: user.nickname, score })
        } catch {
          /* Ignore unrelated or older formats. */
        }
      }
      clear(rows.length ? title || '好友排行' : '暂无成绩')
      rows
        .sort((a, b) => b.score - a.score)
        .slice(0, 10)
        .forEach(({ name, score }, i) => {
          const y = size * (2.7 + i * 1.4)
          ctx.textAlign = 'left'
          ctx.fillText(
            i +
              1 +
              '. ' +
              Array.from(name || '')
                .slice(0, 8)
                .join(''),
            size * 0.3,
            y,
            width * 0.6,
          )
          ctx.textAlign = 'right'
          ctx.fillText(String(score), width - size * 0.3, y, width * 0.35)
        })
    },
    fail() {
      if (ticket === request) clear('加载失败')
    },
  })
})
