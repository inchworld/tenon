import { Prefab } from 'cc'
import { createScope, createEvents } from '../modules/core/index'
import { createAds } from '../modules/ads/index'
import { createAssets } from '../modules/asset/index'
import { platform } from '../modules/platform/index'
import { onForeground } from '../modules/lifecycle/index'
import { createPool } from '../modules/pool/index'
import { createUI } from '../modules/ui/index'
import { loadConfig } from '../modules/config/index'
import { share } from '../modules/share/index'

export async function start(units: Record<string, string>) {
  const scope = createScope()
  const events = createEvents<{ active: boolean }>()
  scope.own(onForeground((value) => events.emit('active', value)))
  const assets = createAssets()
  scope.own(assets.dispose)
  const ads = createAds(units)
  scope.own(ads.dispose)
  const ui = createUI()
  scope.own(ui.dispose)
  const pool = createPool({
    create: () => ({ x: 0 }),
    reset: (item) => {
      item.x = 0
    },
    destroy: () => {},
    capacity: 5,
  })
  scope.own(pool.dispose)
  const config = await loadConfig(
    async () => ({ name: 'Demo' }),
    (v): v is { name: string } => typeof (v as { name: string })?.name === 'string',
  )
  return {
    scope,
    events,
    ads,
    ui,
    pool,
    platform,
    load: () => assets.acquire('panel', Prefab),
    invite: () => share({ title: config.name }),
  }
}
