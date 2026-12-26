import { _decorator, Component, director, instantiate, Prefab, Label, Node, AudioSource, AudioClip } from 'cc'
import { createAssets, createUI, TenonView, createAds, platform, share, onForeground } from './tenon-api'
import { bindViewport, deviceInfo, onEntry, fromSidebar, previewBuild } from './tenon-api'
import { settings } from './settings'
import { rewardButton } from './reward'
import { units } from './units'

const { ccclass } = _decorator
let visits = 0

@ccclass('TenonProbe')
export class Probe extends Component {
  private assets = createAssets()
  private ui = createUI()
  private ads = createAds({ mode: previewBuild ? 'mock' : 'real', units: { bonus: '', ...units } })
  private cleanup: (() => void)[] = []
  private round = { eligible: true }
  async start() {
    const content = new Node('Layout probe')
    this.node.addChild(content)
    this.cleanup.push(
      bindViewport(content, { width: 750, height: 1334 }, (v) => {
        console.log('FIT_RESULT', deviceInfo().windowWidth, JSON.stringify(v))
      }),
      onEntry((value) => console.log('Sidebar', fromSidebar(value))),
    )
    const visit = ++visits
    const { audio, toggle } = settings(
      'anonymous',
      this.node.addComponent(AudioSource),
      this.node.addComponent(AudioSource),
    )
    this.cleanup.push(
      audio.dispose,
      onForeground((v) => console.log('visible', v)),
    )
    const panel = await this.assets.acquire('Panel', Prefab)
    const node = instantiate(panel.value)
    const view = node.getComponent(TenonView)
    if (!view) throw Error('Prefab lost TenonView')
    await this.ui.open({ key: 'settings', load: async () => view.panel({ popup: this.node }) })
    const tone = await this.assets.acquire('tone', AudioClip)
    if (!this.isValid) return
    audio.playMusic(tone.value)
    const button = (y: number, fn: () => void) => {
      const n = new Node('Control')
      n.layer = this.node.layer
      node.addChild(n)
      n.setPosition(0, y)
      const label = n.addComponent(Label)
      label.fontSize = 28
      n.on(Node.EventType.TOUCH_END, fn)
      return label
    }
    const update = () => {
      mute.string = audio.settings.muted ? 'Sound OFF' : 'Sound ON'
      console.log('TENON_STATE', JSON.stringify(audio.settings))
    }
    const mute = button(110, () => {
      toggle()
      update()
    })
    update()
    const request = rewardButton(
      this.ads,
      () => this.round,
      () => {
        ad.string = 'Granted once'
        console.log('BONUS_GRANTED')
      },
    )
    const ad = button(40, async () => {
      const release = audio.holdForAd()
      try {
        const result = await request()
        console.log('BONUS_RESULT', result)
        if (this.isValid && result && result !== 'completed') ad.string = result
      } finally {
        release()
      }
    })
    ad.string = 'Reward'
    const invite = button(-30, async () => {
      const status = await share({ title: 'Demo' })
      if (this.isValid) invite.string = status
    })
    invite.string = 'Share'
    button(-100, () => director.loadScene(visit % 2 ? 'Second' : 'First')).string = 'Next scene'
    console.log('TENON_READY', platform.target, visit, director.getScene()?.name, view.isValid)
    if (visit === 1) this.scheduleOnce(() => director.loadScene('Second'), 0.5)
  }
  onDestroy() {
    this.round.eligible = false
    this.ads.dispose()
    this.ui.dispose()
    this.cleanup.forEach((fn) => fn())
    this.assets.dispose()
  }
}
