import { test, after } from 'node:test'
import fs from 'node:fs'
import { read, write } from '../tools/files.mjs'
import { entry, npm, snapshots, temp } from './helpers.mjs'
import { tasks, startTask, checkTask } from './tasks.mjs'

const root = temp()
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
const { url, first } = snapshots(root)
for (const [id, example, module] of [
  ['revive', 'reward', 'ads'],
  ['migrate', 'migrate', 'storage'],
  ['rank', 'leaderboard', 'rank'],
]) {
  test('game task | ' + id, () => {
    const dir = startTask(root, id, url + first)
    const source = read(dir + '/node_modules/@inchworld/tenon/examples/' + example + '.ts')
    write(dir + '/assets/Task.ts', source.replaceAll(/\.\.\/modules\/\w+\/index/g, './tenon-api'))
    write(dir + '/assets/tenon-api.ts', entry([module]))
    npm(dir, 'run', 'tenon', '--', 'sync', tasks[id].target)
    checkTask(dir, id)
  })
}
