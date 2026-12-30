import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { pkg, read } from '../tools/files.mjs'
import { git, npm, snapshots, temp } from './helpers.mjs'
import { tasks, startTask, checkTask } from './tasks.mjs'

const root = temp()
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }))
const { repo, url, first } = snapshots(root, { blind: true })
const solutions = /examples\/(reward|migrate|leaderboard)\.ts/
test('blind setup | solutions absent from the source history and local links', () => {
  assert.doesNotMatch(git(repo, 'log', '--all', '--name-only', '--format='), solutions)
  assert.doesNotMatch(read(repo + '/README.md'), solutions)
  assert.doesNotMatch(read(repo + '/docs/catalog.md'), solutions)
  assert.doesNotMatch(read(repo + '/tests/README.md'), /task-check|盲测|\.patch/)
})

const functions = { revive: 'rewardButton', migrate: 'scoreSlot', rank: 'seasonBoard' }
for (const [id, name] of Object.entries(functions)) {
  test('blind replay | ' + id, () => {
    const dir = startTask(root, id, url + first)
    const installed = dir + '/node_modules/@inchworld/tenon'
    const catalog = JSON.parse(npm(dir, '--silent', 'run', 'tenon', '--', 'list', '--json'))
    assert(catalog.modules.some((item) => item.id === 'ads'))
    assert(catalog.modules.some((item) => item.id === 'rank'))
    for (const file of ['reward', 'migrate', 'leaderboard'])
      assert(!fs.existsSync(installed + '/examples/' + file + '.ts'))
    git(dir, 'apply', pkg + '/tests/blind/' + id + '.patch')
    npm(dir, 'run', 'tenon', '--', 'sync', tasks[id].target)
    npm(dir, 'run', 'compile:task')
    const game = createRequire(import.meta.url)(dir + '/build/task/Task.js')
    assert.equal(typeof game[name], 'function')
    checkTask(dir, id)
  })
}
