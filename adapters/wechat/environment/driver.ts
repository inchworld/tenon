declare const wx: { getAccountInfoSync?(): { miniProgram: { envVersion: string } } }
export function inspect() {
  return (
    typeof wx !== 'undefined' &&
    ['develop', 'trial'].includes(wx.getAccountInfoSync?.().miniProgram.envVersion ?? '')
  )
}
