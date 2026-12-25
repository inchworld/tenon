;(function () {
  if (typeof tt === 'undefined' || !tt.onShow || typeof globalThis === 'undefined') return
  const state = {
    show: function (options) {
      state.latest = options
      if (state.listener) state.listener(options)
    },
  }
  globalThis.__tenonEntry = state
  tt.onShow(state.show)
})()
