import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { pkg, write } from '../tools/files.mjs'
import { commit, entry, game, git, npm, snapshots, temp } from './helpers.mjs'

// The starter exposes the game contract only. Keep the solution and assertions outside it.
export const tasks = {
  revive: {
    target: 'web',
    prompt:
      '实现 rewardButton，返回异步复活按钮回调。使用 bonus 广告位。请求中再点返回 busy，无资格返回 unavailable，均不发新请求。只有完整观看且仍在原局、有资格时才消耗资格并 grant 一次。取消或暂无广告后能重试，返回广告状态。',
    stub: `import type { RewardedAds } from './tenon-api'
export function rewardButton(ads: RewardedAds, current: () => { eligible: boolean }, grant: () => void) {
  return async () => { throw Error('TODO') }
}`,
  },
  migrate: {
    target: 'web',
    prompt:
      '实现 scoreSlot(gameId, oldKey)，返回可读写的 score 存档槽。把 v1 整数或旧键中的 JSON 整数迁到 v2 的 {best}，只接受非负安全整数。保留原键，已有存档优先。允许恢复有效备份。无法恢复的损坏档或未来版本在读取和直接写入时都要报错，不能覆盖。',
    stub: 'export function scoreSlot(gameId: string, oldKey: string) { throw Error("TODO") }',
  },
  rank: {
    target: 'douyin',
    prompt:
      '实现抖音赛季榜 seasonBoard(key, savedBest)。finish(score) 提交历史与本局最高分，超限时仅将上报值截到 maxRankScore，返回是否实际提交。失败向调用方报错，下一局能重试。open(list) 默认好友榜，支持 all 总榜。close() 取消待展示请求，已展示的榜单由宿主关闭。切榜保留最高分，账号实例独立。',
    stub: 'export function seasonBoard(key: string, savedBest: number) { throw Error("TODO") }',
  },
}

export function startTask(root, id, spec) {
  const task = tasks[id]
  const dir = root + '/' + id
  game(dir, spec, entry(id === 'revive' ? ['ads'] : ['core']))
  write(dir + '/assets/Task.ts', task.stub + '\n')
  write(
    dir + '/tsconfig.json',
    JSON.stringify(
      {
        compilerOptions: { strict: true, target: 'ES2020', module: 'commonjs', rootDir: 'assets' },
        include: ['assets'],
      },
      null,
      2,
    ),
  )
  npm(dir, 'pkg', 'set', 'scripts.typecheck=tsc --noEmit', 'scripts.compile:task=tsc --outDir build/task')
  fs.appendFileSync(
    dir + '/AGENTS.md',
    '\n行为自测先执行 npm run compile:task，再在 Node 测试中用 require("./build/task/Task.js") 加载编译结果。修改后重新编译。\n',
  )
  npm(dir, 'run', 'tenon', '--', 'sync', task.target)
  npm(dir, 'run', 'typecheck')
  git(dir, 'init', '-q')
  commit(dir, 'existing game')
  return dir
}

export function checkTask(dir, id) {
  // Check the candidate's own sync first. Never repair the submission during grading.
  npm(dir, 'run', 'tenon', '--', 'check', tasks[id].target)
  const out = temp()
  try {
    execFileSync(process.execPath, [dir + '/node_modules/typescript/bin/tsc', '--outDir', out], {
      cwd: dir,
      stdio: 'inherit',
    })
    execFileSync(process.execPath, [pkg + '/tests/task-check.mjs', id, out], { cwd: dir, stdio: 'inherit' })
  } finally {
    fs.rmSync(out, { recursive: true, force: true, maxRetries: 3 })
  }
}

if (import.meta.main) {
  const [id, candidate] = process.argv.slice(2)
  if (!Object.hasOwn(tasks, id)) throw Error('Usage: npm run task -- revive|migrate|rank [game-directory]')
  if (candidate) checkTask(path.resolve(candidate), id)
  else {
    const root = temp()
    const { url, first } = snapshots(root, { blind: true })
    const dir = startTask(root, id, url + first)
    console.log(dir)
    console.log('目标 ' + tasks[id].target + '，在 assets/Task.ts 中完成。' + tasks[id].prompt)
  }
}
