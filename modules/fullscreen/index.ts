/** Shared exclusion across interstitials and rewarded video. */
let owner: symbol | undefined
export function claimFullscreen() {
  if (owner) return
  const token = (owner = Symbol())
  return () => {
    if (owner === token) owner = undefined
  }
}
