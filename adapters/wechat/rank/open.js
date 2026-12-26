let generation = 0
bindRank(wx, 0, (frame) => {
  const ticket = ++generation
  const canvas = wx.getSharedCanvas(),
    { width, height } = canvas
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, width, height)
  if (frame.state === 'hidden') return
  const size = Math.min(width / 18, height / Math.max(16, 4 + 1.4 * (frame.rows?.length || 0)))
  ctx.font = size + 'px sans-serif'
  ctx.fillStyle = '#ffffff'
  ctx.textAlign = 'center'
  const labels = { loading: '…', error: '加载失败', empty: '暂无成绩', ready: frame.title || '好友排行' }
  ctx.fillText(labels[frame.state], width / 2, size * 1.2)
  if (!frame.rows) return
  frame.rows.forEach(({ rank, name, score, avatarUrl, isSelf }, i) => {
    const y = size * (2.7 + i * 1.4)
    ctx.textAlign = 'left'
    const avatar = avatarUrl && wx.createImage
    ctx.fillText(
      rank +
        '. ' +
        (isSelf
          ? '我'
          : Array.from(name || '')
              .slice(0, 8)
              .join('')),
      size * (avatar ? 1.6 : 0.3),
      y,
      width * 0.55,
    )
    ctx.textAlign = 'right'
    ctx.fillText(String(score) + frame.suffix, width - size * 0.3, y, width * 0.35)
    if (avatar)
      try {
        const image = wx.createImage()
        image.onload = () => {
          if (ticket === generation) ctx.drawImage(image, size * 0.3, y - size, size, size)
        }
        image.src = avatarUrl
      } catch {
        /* Avatar loading is optional. */
      }
  })
  if (frame.pages > 1 || frame.self?.rank) {
    ctx.textAlign = 'center'
    ctx.fillText(
      [
        frame.self?.rank ? '我 #' + frame.self.rank + ' ' + frame.self.score + frame.suffix : '',
        frame.pages > 1 ? frame.page + 1 + ' / ' + frame.pages : '',
      ]
        .join(' ')
        .trim(),
      width / 2,
      height - size * 0.3,
      width,
    )
  }
})
