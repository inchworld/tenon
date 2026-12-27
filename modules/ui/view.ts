import { _decorator, BlockInputEvents, Component, Node, UITransform } from 'cc'
import { createScope } from '../core/index'
import type { Panel } from './index'

/** Optional Prefab component. Layers are game-owned full-size UI nodes. */
@_decorator.ccclass('TenonView')
export class TenonView extends Component {
  panel(layers: Readonly<Record<string, Node>>): Panel {
    const node = this.node
    return {
      show(layer, masked) {
        const parent = layers[layer]
        if (!parent?.isValid) throw Error('Missing UI layer ' + layer)
        const scope = createScope()
        const hide = () => {
          const errors = scope.dispose()
          if (errors.length) throw errors[0]
        }
        try {
          if (masked) {
            const size = parent.getComponent(UITransform)
            if (!size) throw Error('Layer needs UITransform: ' + layer)
            const mask = new Node('Tenon input mask')
            scope.own(() => {
              if (mask.isValid) mask.destroy()
            })
            mask.layer = parent.layer
            const transform = mask.addComponent(UITransform)
            const fit = () => {
              if (scope.disposed || !mask.isValid) return
              transform.setContentSize(size.contentSize)
              transform.setAnchorPoint(size.anchorPoint)
            }
            for (const event of [Node.EventType.SIZE_CHANGED, Node.EventType.ANCHOR_CHANGED]) {
              scope.own(() => parent.off(event, fit))
              parent.on(event, fit)
            }
            fit()
            mask.addComponent(BlockInputEvents)
            parent.addChild(mask)
          }
          parent.addChild(node)
          return hide
        } catch (error) {
          hide()
          throw error
        }
      },
      dispose() {
        if (node.isValid) node.destroy()
      },
    }
  }
}
