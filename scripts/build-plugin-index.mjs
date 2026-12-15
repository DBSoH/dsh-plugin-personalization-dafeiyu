/** Build or refresh the DSH plugin index that serves in-app Git updates for this bundle. */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const GIT_URL = 'https://github.com/DBSoH/dsh-plugin-personalization-dafeiyu'
const INDEX_FILE = path.join(ROOT, 'plugin-index.json')

function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'))
}

const pkg = readJson('package.json')
const en = readJson('locale/en.json')
const zh = readJson('locale/zh.json')
const icon = fs.readFileSync(path.join(ROOT, 'icon.svg'))
const dataIcon = 'data:image/svg+xml;base64,' + icon.toString('base64')
if (icon.byteLength > 24 * 1024) throw new Error('icon.svg is too large for an inline market icon')

const args = process.argv.slice(2)
function argValue(name) {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

const commit = argValue('--commit') ?? git('rev-parse', 'HEAD')
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('commit must be a full 40-character SHA: ' + commit)
const timestampArg = argValue('--timestamp')
const publishTimestamp = timestampArg === undefined ? Number(git('show', '-s', '--format=%ct', commit)) : Number(timestampArg)
if (!Number.isInteger(publishTimestamp) || publishTimestamp <= 0) throw new Error('invalid publish timestamp')

let previous = []
if (fs.existsSync(INDEX_FILE)) {
  try {
    const old = JSON.parse(fs.readFileSync(INDEX_FILE, 'utf8'))
    const mine = old.plugins?.find(plugin => plugin.name === pkg.name)
    if (Array.isArray(mine?.versions)) previous = mine.versions
  } catch (error) {
    console.warn('Ignoring unreadable existing plugin-index.json:', error.message)
  }
}

const current = {
  version: pkg.version,
  publishTimestamp,
  source: { type: 'git', url: GIT_URL, commit },
  engines: { dsh: pkg.engines.dsh },
}
const byVersion = new Map(previous.filter(v => v && typeof v.version === 'string').map(v => [v.version, v]))
byVersion.set(current.version, current)
const versions = [...byVersion.values()]

const index = {
  format: 1,
  title: {
    en: 'Personalization (dafeiyu) updates',
    zh: '大肥鱼个性化插件更新',
  },
  description: {
    en: 'Update channel for dsh-plugin-personalization-dafeiyu, served from its public GitHub repository.',
    zh: 'dsh-plugin-personalization-dafeiyu 的更新通道，由公开的 GitHub 仓库直接提供。',
  },
  plugins: [
    {
      name: pkg.name,
      title: {
        en: en.meta.title,
        zh: zh.meta.title,
      },
      description: {
        en: pkg.description,
        zh: '在 DeepSeek Harness 中管理可切换的人设预设，以对 KV Cache 友好的方式注入系统提示词，并可选择仅主对话或全局（含子代理）生效。',
      },
      icon: dataIcon,
      author: typeof pkg.author === 'string' ? pkg.author : 'DBSoH',
      homepage: pkg.homepage,
      repository: { url: GIT_URL },
      versions,
    },
  ],
}

fs.writeFileSync(INDEX_FILE, JSON.stringify(index, null, 2) + '\n')
console.log('Wrote plugin-index.json: ' + pkg.name + '@' + pkg.version + ' -> ' + commit + ' (' + versions.length + ' versions)')
