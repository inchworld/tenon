import { hostTarget, memoryStore } from './runtime.mjs'

function callback(handlers, value) {
  if (handlers.success) handlers.success(value)
  else if (handlers.complete) handlers.complete(value)
}

/** Controllable rewarded video instance matching the host Video shape. */
export function fakeVideo(options = {}) {
  const close = new Set()
  const error = new Set()
  const video = {
    shown: 0,
    loaded: 0,
    destroyed: false,
    onClose: (fn) => close.add(fn),
    offClose: (fn) => close.delete(fn),
    onError: (fn) => error.add(fn),
    offError: (fn) => error.delete(fn),
    async load() {
      video.loaded++
      if (options.loadError) throw options.loadError
    },
    async show() {
      video.shown++
      if (options.showError) throw options.showError
    },
    async destroy() {
      video.destroyed = true
    },
    complete(ended = true) {
      for (const fn of [...close]) fn({ isEnded: ended })
    },
    cancel() {
      for (const fn of [...close]) fn({ isEnded: false })
    },
    fail(reason) {
      for (const fn of [...error]) fn(reason)
    },
  }
  return video
}

/**
 * Fake platform host for game-side behavioral tests in Node.
 * Pass the returned env into loadTenon({ target, env }).
 * @example
 * const { env, control } = createHost('wechat')
 * const use = loadTenon({ target: 'wechat', env })
 * const ads = use('ads').createAds({ mode: 'real', units: { bonus: 'unit' } })
 */
export function createHost(target, options = {}) {
  if (!['web', 'wechat', 'douyin'].includes(target)) throw Error('Expected web, wechat or douyin target')
  const storage = memoryStore(options.storage)
  const showListeners = new Set()
  const hideListeners = new Set()
  const resizeListeners = new Set()
  const memoryWarnings = new Set()
  const report = { shares: [], analytics: [], scores: [], posts: [], logins: 0, vibrates: [], frames: [] }
  const videos = []
  const menu = new Map()
  const entry = () => options.enter ?? options.launch ?? { query: {} }

  const shared = {
    getStorageSync: (key) => storage.get(key) ?? '',
    setStorageSync: (key, value) => storage.set(key, value),
    removeStorageSync: (key) => storage.remove(key),
    onShow(fn) {
      showListeners.add(fn)
    },
    offShow(fn) {
      showListeners.delete(fn)
    },
    onHide(fn) {
      hideListeners.add(fn)
    },
    offHide(fn) {
      hideListeners.delete(fn)
    },
    getLaunchOptionsSync: () => options.launch ?? { query: {} },
    getEnterOptionsSync: () => entry(),
    createRewardedVideoAd: ({ adUnitId }) => {
      const video = fakeVideo(options.video)
      video.adUnitId = adUnitId
      videos.push(video)
      return video
    },
    createInterstitialAd: ({ adUnitId }) => {
      const close = new Set()
      return {
        adUnitId,
        loaded: 0,
        shown: 0,
        onClose: (fn) => close.add(fn),
        offClose: (fn) => close.delete(fn),
        onError() {},
        offError() {},
        async load() {
          this.loaded++
        },
        async show() {
          this.shown++
        },
        destroy() {
          for (const fn of [...close]) fn()
        },
      }
    },
    reportEvent: (name, fields) => report.analytics.push({ name, fields }),
    setPreferredFramesPerSecond: (rate) => report.frames.push(rate),
    onWindowResize(fn) {
      resizeListeners.add(fn)
    },
    offWindowResize(fn) {
      resizeListeners.delete(fn)
    },
    onMemoryWarning(fn) {
      memoryWarnings.add(fn)
    },
    offMemoryWarning(fn) {
      memoryWarnings.delete(fn)
    },
    shareAppMessage: (data) => {
      report.shares.push(data)
      if (typeof data.success === 'function') {
        if (options.shareOutcome === 'cancel') data.cancel()
        else if (options.shareOutcome === 'fail') data.fail({ errMsg: 'share fail' })
        else data.success()
      }
    },
    showShareMenu: () => {},
    onShareAppMessage: (fn) => menu.set('card', fn),
    offShareAppMessage: () => menu.delete('card'),
    onShareTimeline: (fn) => menu.set('timeline', fn),
    offShareTimeline: () => menu.delete('timeline'),
    login: (handlers) => {
      report.logins++
      callback(handlers, options.credentials ?? { code: 'test-code' })
    },
    getUpdateManager: () => options.updateManager,
  }

  const env = {}
  Object.defineProperty(env, hostTarget, { value: target })
  let web

  if (target === 'wechat') {
    env.wx = {
      ...shared,
      getAccountInfoSync: () => ({ miniProgram: { envVersion: options.envVersion ?? 'release' } }),
      getWindowInfo: () => options.windowInfo ?? { windowWidth: 375, windowHeight: 667, pixelRatio: 2 },
      getDeviceInfo: () => options.deviceInfo ?? { platform: 'devtools', system: 'iOS 17', model: 'iPhone' },
      getMenuButtonBoundingClientRect: () => options.capsule ?? { bottom: 80 },
      vibrateShort: (handlers) => {
        report.vibrates.push(handlers.type)
        callback(handlers)
      },
      vibrateLong: (handlers) => {
        report.vibrates.push('long')
        callback(handlers)
      },
      createCustomAd: ({ adUnitId }) => ({
        adUnitId,
        shown: 0,
        onError() {},
        offError() {},
        onResize() {},
        offResize() {},
        async show() {
          this.shown++
        },
        hide() {},
        destroy() {},
      }),
      createBannerAd: ({ adUnitId }) => ({
        adUnitId,
        shown: 0,
        onError() {},
        offError() {},
        onResize() {},
        offResize() {},
        async show() {},
        hide() {},
        destroy() {},
      }),
      authorize: (handlers) => callback(handlers),
      setUserCloudStorage: ({ KVDataList, ...handlers }) => {
        for (const item of KVDataList) report.scores.push(JSON.parse(item.value).wxgame.score)
        callback(handlers)
      },
      getOpenDataContext: () => ({ postMessage: (data) => report.posts.push(data) }),
      cloud: options.cloud,
    }
  } else if (target === 'douyin') {
    env.tt = {
      ...shared,
      getEnvInfoSync: () => ({ microapp: { envType: options.envType ?? 'production' } }),
      getSystemInfoSync: () =>
        options.systemInfo ?? { windowWidth: 375, windowHeight: 667, SDKVersion: '3.5.0' },
      getMenuButtonLayout: () => options.capsule ?? { bottom: 80 },
      vibrateShort: (handlers) => {
        report.vibrates.push(handlers.type)
        callback(handlers)
      },
      vibrateLong: (handlers) => {
        report.vibrates.push('long')
        callback(handlers)
      },
      createBannerAd: ({ adUnitId }) => ({
        adUnitId,
        shown: 0,
        onError() {},
        offError() {},
        onResize() {},
        offResize() {},
        async show() {},
        hide() {},
        destroy() {},
      }),
      login: (handlers) => {
        report.logins++
        callback(handlers, options.credentials ?? { code: 'test-code' })
      },
      setImRankData: (handlers) => {
        report.scores.push(Number(handlers.value))
        callback(handlers)
      },
      getImRankList: (handlers) => callback(handlers),
      getGameRecorderManager: () => options.recorder,
      checkScene: (handlers) => callback(handlers, { isExist: !!options.sidebar }),
      navigateToScene: (handlers) => callback(handlers),
      createCloud: options.createCloud,
    }
  } else {
    const listeners = { visibility: new Set(), resize: new Set() }
    const query = new URLSearchParams(options.query ?? {}).toString()
    const document = {
      hidden: false,
      addEventListener(type, fn) {
        if (type === 'visibilitychange') listeners.visibility.add(fn)
      },
      removeEventListener(type, fn) {
        if (type === 'visibilitychange') listeners.visibility.delete(fn)
      },
    }
    const window = {
      innerWidth: options.windowInfo?.windowWidth ?? 375,
      innerHeight: options.windowInfo?.windowHeight ?? 667,
      devicePixelRatio: options.windowInfo?.pixelRatio ?? 2,
      location: { hostname: options.hostname ?? 'localhost', search: query ? '?' + query : '' },
      addEventListener(type, fn) {
        if (type === 'resize') listeners.resize.add(fn)
      },
      removeEventListener(type, fn) {
        if (type === 'resize') listeners.resize.delete(fn)
      },
    }
    window.visualViewport = window
    env.location = window.location
    env.navigator = { share: options.share, vibrate: options.vibrate }
    env.localStorage = {
      getItem: (key) => storage.get(key),
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.remove(key),
    }
    env.window = window
    env.document = document
    env.globalThis = { localStorage: env.localStorage }
    web = { document, listeners }
  }

  const control = {
    storage,
    report,
    videos,
    menu,
    /** Notify lifecycle/launch listeners; on web also flips document.hidden and fires visibilitychange. */
    show(value) {
      for (const fn of [...showListeners]) fn(value ?? entry())
      if (web) {
        web.document.hidden = false
        for (const fn of [...web.listeners.visibility]) fn()
      }
    },
    hide() {
      for (const fn of [...hideListeners]) fn()
      if (web) {
        web.document.hidden = true
        for (const fn of [...web.listeners.visibility]) fn()
      }
    },
    resize() {
      for (const fn of [...resizeListeners]) fn()
      if (web) for (const fn of [...web.listeners.resize]) fn()
    },
    memoryWarning() {
      for (const fn of [...memoryWarnings]) fn()
    },
    /** Complete (default) or cancel the latest rewarded video. */
    completeVideo(ended = true) {
      const video = videos.at(-1)
      if (!video) throw Error('No rewarded video was created')
      if (ended) video.complete(true)
      else video.cancel()
    },
    failVideo(reason = Error('ad error')) {
      const video = videos.at(-1)
      if (!video) throw Error('No rewarded video was created')
      video.fail(reason)
    },
  }
  return { env, control }
}
