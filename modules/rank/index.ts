/**
 * @summary 好友榜/总榜最佳分串行上报与展示。
 * @keywords 排行榜 好友榜 榜单 排名 分数 leaderboard
 * @support web unsupported 无宿主排行榜
 * @support wechat native 好友榜依赖开放数据域
 * @support douyin native 使用宿主榜单
 * @limit 每个用户和 key 各一个实例；score 非负整数且 ≤ maxRankScore；微信仅好友榜，抖音可切总榜；hide 返回宿主是否接管关闭。
 * @example examples/leaderboard.ts
 * @verify 串行上报、断网重试、并发去重、切榜、赛季隔离。
 */
import { submit, show, control } from './driver'
export const maxRankScore = 2147483646
export interface RankOptions {
  relation?: 'friend' | 'all' | 'default'
  suffix?: string
  pageSize?: number
}
/** Keep a single instance per user and key. Use one write strategy per instance. */
export function createFriendRank(key: string, title = '', options: RankOptions = {}) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(key)) throw Error('Invalid rank key')
  const size = options.pageSize ?? 10
  if (!Number.isInteger(size) || size < 1 || size > 100) throw RangeError('Invalid page size')
  let revision = 0,
    best = -1
  let tail = Promise.resolve()
  function write(score: number, onlyBest: boolean) {
    if (!Number.isInteger(score) || score < 0 || score > maxRankScore)
      return Promise.reject(new RangeError('Invalid rank score'))
    const job = tail.then(async () => {
      if (onlyBest && score <= best) return false
      await submit(key, score)
      best = score
      return true
    })
    tail = job.then(
      () => {},
      () => {},
    )
    return job
  }
  return {
    async submit(score: number) {
      await write(score, false)
    },
    /** Compares successful writes in this instance. Pass the saved best again after a failed upload. */
    submitBest: (score: number) => write(score, true),
    /** Select the native list without resetting the score queue. */
    show(relation = options.relation) {
      const ticket = ++revision
      return show(key, title, { ...options, relation }, () => revision === ticket)
    },
    page: (delta: 1 | -1) => control(key, delta),
    /** Cancel pending opens. Returns false when the host owns dismissal (Douyin). */
    hide() {
      revision++
      return control(key, 0)
    },
  }
}
