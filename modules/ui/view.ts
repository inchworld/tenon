import { _decorator, BlockInputEvents, Component, Node, UITransform } from 'cc'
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
        let mask: Node | undefined
        if (masked) {
          const size = parent.getComponent(UITransform)
          if (!size) throw Error('Layer needs UITransform: ' + layer)
          mask = new Node('Tenon input mask')
          mask.layer = parent.layer
          mask.addComponent(UITransform).setContentSize(size.contentSize)
          mask.addComponent(BlockInputEvents)
          parent.addChild(mask)
        }
        parent.addChild(node)
        return () => {
          if (mask?.isValid) mask.destroy()
        }
      },
      dispose() {
        if (node.isValid) node.destroy()
      },
    }
  }
}
