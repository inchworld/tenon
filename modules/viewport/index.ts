import { sys, view, game, Game, Widget, type Node } from 'cc'
import { deviceInfo, onWindowResize, type DeviceInfo } from '../device/index'
import { createScope } from '../core/index'
export interface Design {
  width: number
  height: number
  avoidCapsule?: boolean
}
interface Area {
  x: number
  y: number
  width: number
  height: number
}
const valid = (n: number) => Number.isFinite(n) && n > 0
/** Bounds use a top-left origin. Cocos supplies its safe rectangle from bottom-left. */
export function fitSurface(
  design: Design,
  width: number,
  height: number,
  area?: Area,
  host: DeviceInfo = {},
) {
  const { width: dw, height: dh } = design
  if (!valid(dw) || !valid(dh)) throw RangeError('Invalid design dimensions')
  if (!valid(width) || !valid(height)) return null
  let left = 0,
    right = width,
    top = 0,
    bottom = height
  function intersect(l: number, r: number, t: number, b: number) {
    const x = Math.max(left, l),
      y = Math.max(top, t),
      endX = Math.min(right, r),
      endY = Math.min(bottom, b)
    if (endX > x && endY > y) {
      left = x
      right = endX
      top = y
      bottom = endY
    }
  }
  if (area) intersect(area.x, area.x + area.width, height - area.y - area.height, height - area.y)
  const w = valid(host.windowWidth ?? 0) ? host.windowWidth! : width,
    h = valid(host.windowHeight ?? 0) ? host.windowHeight! : height
  const sx = width / w,
    sy = height / h,
    rect = host.safeArea
  if (rect && rect.left >= 0 && rect.top >= 0 && rect.right <= w && rect.bottom <= h)
    intersect(rect.left * sx, rect.right * sx, rect.top * sy, rect.bottom * sy)
  const capsule = design.avoidCapsule === false ? undefined : host.capsuleBottom
  const pending = capsule !== undefined && !(capsule > 0 && (capsule + 4) * sy < bottom)
  if (capsule !== undefined) {
    const inset = pending ? top + 44 * sy : Math.max(top, (capsule + 4) * sy)
    if (inset < bottom) top = inset
  }
  const scale = Math.min((right - left) / dw, (bottom - top) / dh)
  const x = (left + right - width - dw * scale) / 2,
    y = (height - top - bottom + dh * scale) / 2
  return {
    width,
    height,
    left,
    right,
    top,
    bottom,
    scale,
    x,
    y,
    pending,
    extra: (bottom - top) / scale - dh,
    cover: Math.max(width / dw, height / dh),
  }
}
export type Surface = NonNullable<ReturnType<typeof fitSurface>>
export function edgeOffset(extra: number, limit: number) {
  return Math.min(Math.max(0, limit), Math.max(0, extra - 60) * 0.3)
}
export function safeViewport(design: Design) {
  return measure(design, dimensions())
}
function dimensions() {
  const { width: frameWidth, height: frameHeight } = view.getFrameSize()
  const { width, height } = view.getVisibleSize()
  return { frameWidth, frameHeight, width, height }
}
function measure(design: Design, size: ReturnType<typeof dimensions>) {
  let area: Area | undefined
  try {
    area = sys.getSafeAreaRect(false)
  } catch {
    /* No native safe area. */
  }
  const host = deviceInfo()
  return fitSurface(design, size.width, size.height, area, {
    ...host,
    windowWidth: host.windowWidth || size.frameWidth,
    windowHeight: host.windowHeight || size.frameHeight,
  })
}
/** Use a top-left anchored content node under a centered full-screen Canvas. */
export function bindViewport(
  root: Node,
  design: Design,
  layout?: (surface: Surface) => void,
  beforeChange?: () => void,
) {
  let frameWidth = 0,
    frameHeight = 0,
    previous: Surface | undefined
  const scope = createScope()
  let cancel = () => {}
  let revision = 0
  let burst: ReturnType<typeof dimensions> | undefined
  const resize = () => refresh(true)
  const show = () => refresh(false)
  function refresh(resizing: boolean) {
    if (scope.disposed) return
    const start = revision
    const initial = dimensions()
    if (start !== revision || scope.disposed) return
    // Both resize sources can fire together. The scheduled zero-delay pass will
    // read fresh insets even when the frame and visible size stay unchanged.
    if (
      resizing &&
      burst &&
      initial.frameWidth === burst.frameWidth &&
      initial.frameHeight === burst.frameHeight &&
      initial.width === burst.width &&
      initial.height === burst.height
    )
      return
    // A transform or layout callback can synchronously trigger another resize.
    const ticket = ++revision
    const current = () => ticket === revision && !scope.disposed
    cancel()
    function fit(step: number) {
      if (!current()) return
      burst = undefined
      const size = step ? dimensions() : initial
      if (!current()) return
      const v = measure(design, size)
      if (!current()) return
      if (v) {
        if (beforeChange) {
          const changed =
            previous &&
            (size.frameWidth !== frameWidth ||
              size.frameHeight !== frameHeight ||
              Math.abs(previous.x - v.x) > 0.01 ||
              Math.abs(previous.y - v.y) > 0.01 ||
              Math.abs(previous.scale - v.scale) > 0.0001)
          previous = v
          frameWidth = size.frameWidth
          frameHeight = size.frameHeight
          if (changed) beforeChange()
          if (!current()) return
        }
        root.setScale(v.scale, v.scale, 1)
        if (!current()) return
        root.setPosition(v.x, v.y, root.position.z)
        if (!current()) return
        layout?.(v)
      }
      if (current() && step < 3 && (!step || !v || v.pending)) {
        cancel = scope.after([0, 150, 500][step], () => fit(step + 1))
        if (resizing && !step) burst = initial
      }
    }
    fit(0)
  }
  try {
    scope.own(onWindowResize(resize))
    view.on('canvas-resize', resize)
    scope.own(() => view.off('canvas-resize', resize))
    game.on(Game.EVENT_SHOW, show)
    scope.own(() => game.off(Game.EVENT_SHOW, show))
    show()
    return () => {
      scope.dispose()
    }
  } catch (error) {
    scope.dispose()
    throw error
  }
}

/** For a centered backdrop under a page centered inside the safe content. */
export function fitBackdrop(node: Node, root: Node, design: Design) {
  const { width, height } = view.getVisibleSize(),
    scale = root.scale.x
  if (!(scale > 0 && width > 0 && height > 0)) return
  const cover = Math.max(width / design.width, height / design.height) / scale
  node.setScale(cover, cover, 1)
  node.setPosition(
    -root.position.x / scale - design.width / 2,
    -root.position.y / scale + design.height / 2,
    node.position.z,
  )
}
/** Capture once per mounted prefab. Reapply after animations or pass zero to reset. */
export function pageMargins(upper: readonly Node[], lower: readonly Node[], limit = 36) {
  function capture(node: Node, above: boolean) {
    const widget = node.getComponent(Widget)
    const start = widget ? (above ? widget.top : widget.bottom) : node.position.y
    return (distance: number) => {
      if (!node.isValid) return
      if (widget) {
        if (above) widget.top = start - distance
        else widget.bottom = start - distance
        widget.updateAlignment()
      } else node.setPosition(node.position.x, start + (above ? distance : -distance), node.position.z)
    }
  }
  const align = [...upper.map((n) => capture(n, true)), ...lower.map((n) => capture(n, false))]
  return (extra: number) => {
    const distance = edgeOffset(extra, limit)
    for (const move of align) move(distance)
  }
}
