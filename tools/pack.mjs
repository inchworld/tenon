import fs from 'node:fs'
import { zipSync } from 'fflate'
import { checkOutput } from './audit.mjs'
import { run } from './sync.mjs'
import { stat, hash, expect } from './files.mjs'

export function pack(target, preview = false) {
  const plan = run(target, false, preview)
  const root = 'build/' + target
  const { files, game } = checkOutput(root, plan)
  const entries = Object.create(null)
  for (const [name, expected] of Object.entries(files)) {
    if (expected === 'dir' || /\.map$/i.test(name)) continue
    expect(
      !/(^|\/)(\.env(?:\..*)?|\.git|project\.private\.config\.json)$|\.(key|pem|p12|pfx|keystore|ts|log)$/i.test(
        name,
      ),
      'Private or source file: ' + name,
    )
    const content = fs.readFileSync(root + '/' + name)
    expect(hash(content) === expected, 'Changed while packing: ' + name)
    entries[name] = [content, { mtime: new Date(2000, 0, 1) }]
  }
  const zip = zipSync(entries, { level: 6 })
  stat('releases')
  fs.mkdirSync('releases', { recursive: true })
  const file =
    'releases/' +
    target +
    (preview ? '-preview-' : '-') +
    game.slice(0, 12) +
    '-' +
    hash(zip).slice(0, 12) +
    '.zip'
  if (stat(file)) expect(hash(fs.readFileSync(file)) === hash(zip), 'Archive exists: ' + file)
  else fs.writeFileSync(file, zip, { flag: 'wx' })
  console.log(file, zip.length, 'bytes')
  return file
}
