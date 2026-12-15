import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import module from 'node:module'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Register a minimal mock for '@deepseek-ai/schemastery' so Host index.js can be imported standalone.
const mockSchemaSource = `
function makeNode(type, extra = {}) {
  const node = {
    type,
    meta: {},
    ...extra,
    default(val) { this.meta.default = val; return this },
    required() { this.meta.required = true; return this },
    description(text) { this.meta.description = text; return this },
    volatile() { this.meta.volatile = true; return this },
    toJSON() { return { type: this.type, meta: { ...this.meta } } },
  }
  return node
}
const z = {
  boolean: () => makeNode('boolean'),
  string: () => makeNode('string'),
  union: (list) => makeNode('union', { list }),
  array: (inner) => makeNode('array', { inner }),
  object: (dict) => makeNode('object', { dict }),
}
export default z
`

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@deepseek-ai/schemastery') {
      return { shortCircuit: true, url: 'mock://schemastery' }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url === 'mock://schemastery') {
      return { shortCircuit: true, format: 'module', source: mockSchemaSource }
    }
    return nextLoad(url, context)
  },
})

const hostMod = await import(new URL('../index.js', import.meta.url).href)
const clientSource = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')

function createVolatile(initial) {
  let current = initial
  return {
    get: () => current,
    set: (next) => { current = next },
  }
}

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'))
}

/** Expand the package files whitelist entries used by this bundle. */
function packagedFiles(entries) {
  const out = []
  const add = (rel) => out.push(rel.split(path.sep).join('/'))
  const walk = (rel) => {
    const full = path.join(ROOT, rel)
    if (fs.statSync(full).isDirectory()) {
      for (const name of fs.readdirSync(full)) walk(path.join(rel, name))
    } else {
      add(rel)
    }
  }
  for (const entry of entries) {
    if (entry.includes('*')) {
      const dir = path.dirname(entry)
      const suffix = path.extname(entry)
      for (const name of fs.readdirSync(path.join(ROOT, dir))) {
        if (!name.endsWith(suffix)) continue
        add(path.join(dir, name))
      }
    } else {
      walk(entry)
    }
  }
  return [...new Set(out)]
}

function createHookRuntime() {
  const state = []
  const refs = []
  const memos = []
  const effects = []
  let cursor = 0
  let pendingEffects = []
  let mountedComponent = null
  let mountedProps = null

  const React = {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children }
    },
    useState(init) {
      const index = cursor++
      if (!(index in state)) {
        state[index] = typeof init === 'function' ? init() : init
      }
      const set = (next) => {
        state[index] = typeof next === 'function' ? next(state[index]) : next
      }
      return [state[index], set]
    },
    useRef(init) {
      const index = cursor++
      if (!(index in refs)) refs[index] = { current: init }
      return refs[index]
    },
    useMemo(factory, deps) {
      const index = cursor++
      const prev = memos[index]
      const changed = !prev
        || (deps !== undefined && (prev.deps === undefined
          || deps.length !== prev.deps.length
          || deps.some((dep, i) => !Object.is(dep, prev.deps[i]))))
      if (changed) memos[index] = { value: factory(), deps }
      return memos[index].value
    },
    useEffect(effect, deps) {
      const index = cursor++
      pendingEffects.push({ index, effect, deps })
    },
    useId() {
      const index = cursor++
      return 'dsh-pers-test-' + index
    },
  }

  function sameDeps(a, b) {
    if (a === undefined || b === undefined) return false
    if (a.length !== b.length) return false
    return a.every((dep, i) => Object.is(dep, b[i]))
  }

  return {
    React,
    mount(component, props) {
      mountedComponent = component
      mountedProps = () => (typeof props === 'function' ? props() : props)
      return this.render()
    },
    render() {
      assert.ok(mountedComponent, 'no component mounted')
      cursor = 0
      pendingEffects = []
      const tree = mountedComponent(mountedProps())
      for (const pending of pendingEffects) {
        const prev = effects[pending.index]
        if (prev && sameDeps(prev.deps, pending.deps)) continue
        if (prev && typeof prev.cleanup === 'function') prev.cleanup()
        const cleanup = pending.effect()
        effects[pending.index] = { deps: pending.deps, cleanup }
      }
      return tree
    },
  }
}

function findAll(node, predicate, out = []) {
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out)
    return out
  }
  if (node === null || node === undefined || typeof node !== 'object') return out
  if (predicate(node)) out.push(node)
  for (const child of node.children || []) findAll(child, predicate, out)
  return out
}

function textContent(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textContent).join('')
  return (node.children || []).map(textContent).join('')
}

function loadClientWith(runtime) {
  let loadedDef = null
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(def) { loadedDef = def },
      },
    },
  }
  vm.runInNewContext(clientSource, sandbox, { filename: 'client.js' })
  assert.ok(loadedDef, 'client.js did not invoke window.__ModuleLoader__.load')
  const requiredModules = []
  const plugin = loadedDef.factory((specifier) => {
    requiredModules.push(specifier)
    if (specifier !== 'react') throw new Error('Forbidden client require: ' + specifier)
    return runtime.React
  })
  return { loadedDef, plugin, requiredModules }
}

function createFakeForm(initialConfig, initialRevision = 7) {
  let snapshot = {
    status: 'ready',
    writable: true,
    revision: initialRevision,
    value: structuredClone(initialConfig),
  }
  const calls = []
  return {
    calls,
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    setSnapshot(next) {
      snapshot = { ...snapshot, ...next }
    },
    async mutate(ops, expectedRevision) {
      calls.push({ ops: structuredClone(ops), revision: expectedRevision })
      if (expectedRevision !== snapshot.revision) return false
      const next = structuredClone(snapshot.value)
      for (const op of ops) {
        if (op.op !== 'set') continue
        let target = next
        for (let i = 0; i < op.path.length - 1; i += 1) {
          const key = op.path[i]
          if (target[key] === null || typeof target[key] !== 'object') target[key] = {}
          target = target[key]
        }
        target[op.path[op.path.length - 1]] = structuredClone(op.value)
      }
      snapshot = { ...snapshot, revision: snapshot.revision + 1, value: next }
      return true
    },
  }
}

function mountSection(form) {
  const runtime = createHookRuntime()
  const { loadedDef, plugin, requiredModules } = loadClientWith(runtime)
  let registeredDicts = null
  const registeredSlots = []
  const ctx = {
    effect(fn) { fn() },
    locale: {
      register(ns, dicts) {
        registeredDicts = { ns, dicts }
        return () => {}
      },
      bind(ns) {
        return (key) => registeredDicts.dicts.zh[key] ?? key
      },
    },
    configForms: {
      get(id) {
        assert.equal(id, 'personalization-dafeiyu')
        return form
      },
      whileServed(ids, cb) {
        assert.deepEqual([...ids], ['personalization-dafeiyu'])
        return cb(new Set(ids))
      },
    },
    slots: {
      inject(slotName, cb) { return cb() },
      register(options, component) {
        registeredSlots.push({ options, component })
        return () => {}
      },
    },
  }
  plugin.apply(ctx)
  const section = registeredSlots.find(entry => entry.options.name === 'settings.section')
  const injected = section.options.inject()
  const t = (key) => registeredDicts.dicts.zh[key] ?? key
  const render = () => runtime.mount(section.component, () => ({
    t,
    useForm: (selector) => selector(form.getSnapshot()),
    saveConfig: injected.saveConfig,
    close: () => {},
  }))
  return { runtime, loadedDef, plugin, requiredModules, registeredDicts, registeredSlots, section, injected, t, render }
}

const flush = async () => {
  await Promise.resolve()
  await new Promise(resolve => setImmediate(resolve))
}

const baseConfig = {
  enabled: true,
  scope: 'main-only',
  activePresetId: 'default',
  presets: [{ id: 'default', name: '默认预设', instructions: 'Original persona.' }],
}

test('manifest, locales, detail documents, patch, and artwork follow the DSH 0.3.0-rc.2 bundle specification', () => {
  const pkg = readJson('package.json')
  assert.equal(pkg.name, 'dsh-plugin-personalization-dafeiyu')
  assert.equal(pkg.version, '0.2.0')
  assert.equal(pkg.license, 'MIT')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.engines?.dsh, '^0.3.0-rc.2')
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh?.client?.platform, 'web')
  assert.equal(pkg.dsh?.client?.immediately, true)
  assert.ok(Array.isArray(pkg.dsh?.client?.inject))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-locale'))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'))

  for (const [key, rel] of Object.entries(pkg.exports)) {
    if (rel.includes('*')) {
      const sample = rel.replace('*', 'zh')
      assert.ok(fs.existsSync(path.join(ROOT, sample)), 'Missing export target for ' + key + ': ' + sample)
      continue
    }
    assert.ok(fs.existsSync(path.join(ROOT, rel)), 'Missing export target for ' + key + ': ' + rel)
  }
  assert.ok(pkg.exports['./icon'], 'Icon must be exported at ./icon')
  assert.ok(pkg.exports['./locale/*.json'], 'Locales must be exported at ./locale/*.json')

  for (const rel of packagedFiles(pkg.files)) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), 'Missing packaged file: ' + rel)
  }
  const packed = packagedFiles(pkg.files)
  for (const required of ['index.js', 'client.js', 'cordis.patch.yml', 'icon.svg', 'locale/en.json', 'locale/zh.json', 'docs/DETAIL.md', 'docs/DETAIL.zh.md', 'docs/preview.svg']) {
    assert.ok(packed.includes(required), 'files whitelist omits ' + required)
  }

  const patchYml = fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8')
  assert.match(patchYml, /id:\s*personalization-dafeiyu/)
  assert.match(patchYml, /name:\s*['"]?dsh-plugin-personalization-dafeiyu['"]?/)

  for (const loc of ['en', 'zh']) {
    const data = readJson('locale/' + loc + '.json')
    assert.ok(typeof data.meta?.title === 'string' && data.meta.title.length > 0)
    assert.ok(typeof data.meta?.description === 'string' && data.meta.description.length > 20)
    assert.match(data.meta.description, loc === 'en' ? /Settings → Personalization/ : /设置 → 个性化/)
    const detail = data.meta?.detail
    assert.equal(detail, loc === 'en' ? 'docs/DETAIL.md' : 'docs/DETAIL.zh.md')
    const documentPath = path.join(ROOT, detail)
    assert.ok(fs.existsSync(documentPath), 'meta.detail names a missing file: ' + detail)
    const lines = fs.readFileSync(documentPath, 'utf8').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    assert.equal(lines.length, 1, 'detail document must contain exactly one image line: ' + detail)
    const match = lines[0].match(/^!\[([^\]]+)\]\(([^)]+)\)$/)
    assert.ok(match, 'detail document image syntax is invalid: ' + detail)
    if (loc === 'zh') assert.match(match[1], /[\u4e00-\u9fff]/)
    const imagePath = path.resolve(path.dirname(documentPath), match[2])
    assert.ok(fs.existsSync(imagePath), 'detail image is missing: ' + match[2])
    const svg = fs.readFileSync(imagePath, 'utf8')
    assert.match(svg, /width="640"\s+height="300"\s+viewBox="0 0 640 300"/)
    assert.doesNotMatch(svg, /<(script|style|text|image|foreignObject|animate|set)\b/i)
    assert.doesNotMatch(svg, /\son[a-z]+\s*=/i)
    assert.doesNotMatch(svg, /font-family|@font-face/i)
    assert.doesNotMatch(svg, /(?:href|src)\s*=\s*['"]https?:/i)
    assert.ok(Buffer.byteLength(svg) <= 1024 * 1024)
  }

  const svgBuf = fs.readFileSync(path.join(ROOT, 'icon.svg'))
  assert.ok(svgBuf.byteLength > 0 && svgBuf.byteLength <= 256 * 1024)
  const svg = svgBuf.toString('utf8')
  assert.match(svg, /width="36"\s+height="36"\s+viewBox="0 0 36 36"/)
  assert.doesNotMatch(svg, /<(script|style|text|image|foreignObject|animate|set)\b/i)
  assert.doesNotMatch(svg, /\son[a-z]+\s*=/i)
})

test('Published plugin index offers the current package from a pinned Git commit for in-app updates', () => {
  const pkg = readJson('package.json')
  const index = readJson('plugin-index.json')
  assert.equal(index.format, 1)
  assert.ok(index.title && typeof index.title.en === 'string' && typeof index.title.zh === 'string')
  assert.ok(Array.isArray(index.plugins) && index.plugins.length === 1)
  const plugin = index.plugins[0]
  assert.equal(plugin.name, pkg.name)
  assert.equal(plugin.title.en, readJson('locale/en.json').meta.title)
  assert.equal(plugin.title.zh, readJson('locale/zh.json').meta.title)
  assert.equal(plugin.icon, 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(ROOT, 'icon.svg')).toString('base64'))
  assert.equal(plugin.repository.url, 'https://github.com/DBSoH/dsh-plugin-personalization-dafeiyu')
  const version = plugin.versions.find(entry => entry.version === pkg.version)
  assert.ok(version, 'index must list the current package version')
  assert.equal(version.source.type, 'git')
  assert.equal(version.source.url, 'https://github.com/DBSoH/dsh-plugin-personalization-dafeiyu')
  assert.match(version.source.commit, /^[0-9a-f]{40}$/)
  assert.equal(version.engines.dsh, pkg.engines.dsh)
  assert.ok(Number.isInteger(version.publishTimestamp) && version.publishTimestamp > 0)
  // The pinned commit must really carry the published manifest version and DSH range.
  if (fs.existsSync(path.join(ROOT, '.git'))) {
    const pinned = JSON.parse(execFileSync('git', ['show', version.source.commit + ':package.json'], { cwd: ROOT, encoding: 'utf8' }))
    assert.equal(pinned.name, pkg.name)
    assert.equal(pinned.version, pkg.version)
    assert.equal(pinned.engines.dsh, pkg.engines.dsh)
    assert.equal(pinned.dsh.bundle.patch, pkg.dsh.bundle.patch)
  }
  // The previous release stays listed for rollback and for testing update discovery.
  const previous = plugin.versions.find(entry => entry.version === '0.1.0')
  assert.ok(previous)
  assert.equal(previous.source.type, 'git')
  assert.equal(previous.source.url, version.source.url)
  assert.notEqual(previous.source.commit, version.source.commit)
})

test('Host Config schema marks all user-facing fields as volatile and describes them for the config catalog', () => {
  const dict = hostMod.Config.dict
  for (const field of ['enabled', 'scope', 'activePresetId', 'presets']) {
    assert.ok(dict[field], 'Missing config field: ' + field)
    assert.equal(dict[field].meta.volatile, true, 'Field ' + field + ' must be volatile')
    assert.ok(typeof dict[field].meta.description === 'string' && dict[field].meta.description.length > 0, 'Field ' + field + ' needs a description')
  }
})

test('Host section order follows the runtime deployment suffix order when the API is available', () => {
  assert.equal(typeof hostMod.resolveSectionOrder, 'function')
  assert.equal(hostMod.resolveSectionOrder({ getSectionOrder: (name) => (name === 'DEPLOYMENT_PERSONA_SUFFIX' ? 20400 : undefined) }), 20450)
  assert.equal(hostMod.resolveSectionOrder({ getSectionOrder: () => 10200 }), 10250)
  assert.equal(hostMod.resolveSectionOrder({ getSectionOrder: () => undefined }), 10250)
  assert.equal(hostMod.resolveSectionOrder({}), 10250)
  assert.equal(hostMod.resolveSectionOrder(undefined), 10250)
})

test('Host notices stay truthful when instructions become empty or the plugin retires', () => {
  assert.equal(typeof hostMod.REPLACEMENT_NOTICE, 'string')
  assert.equal(typeof hostMod.RETIREMENT_NOTICE, 'string')
  assert.match(hostMod.REPLACEMENT_NOTICE, /if none (are|is) shown/i)
  assert.doesNotMatch(hostMod.REPLACEMENT_NOTICE, /follow the updated instructions below/i)
  assert.match(hostMod.RETIREMENT_NOTICE, /no longer active/i)
  assert.match(hostMod.RETIREMENT_NOTICE, /no longer apply/i)
  assert.match(hostMod.RETIREMENT_NOTICE, /personalization/i)
})

test('Host plugin injects tail section with live order, KV-cache-safe placement, literal text, preset switching, and scope filtering', () => {
  const settingsCalls = []
  const sections = []
  let disposedSettings = false
  let disposedSection = false

  const effects = []
  const fakeCtx = {
    fiber: { id: 'fiber-1' },
    inject(deps, cb) {
      const child = {
        settings: {
          configure(opts, fiber) {
            settingsCalls.push({ opts, fiber })
            return () => { disposedSettings = true }
          },
        },
        systemPrompt: {
          getSectionOrder(name) {
            return name === 'DEPLOYMENT_PERSONA_SUFFIX' ? 20400 : undefined
          },
          section(def) {
            sections.push(def)
            return () => { disposedSection = true }
          },
        },
        effect(fn) {
          const dispose = fn()
          if (typeof dispose === 'function') effects.push(dispose)
        },
      }
      cb(child)
    },
  }

  const enabled = createVolatile(true)
  const scope = createVolatile('main-only')
  const activePresetId = createVolatile('persona-a')
  const presets = createVolatile([
    { id: 'persona-a', name: '傲娇人设', instructions: '【PERSONA_CONFIG】\nLITERAL={{cwd}}\nLANG_ZH_CN_ONLY' },
    { id: 'persona-b', name: '极简助手', instructions: 'Be concise and direct.' },
  ])

  hostMod.apply(fakeCtx, { enabled, scope, activePresetId, presets })

  assert.equal(settingsCalls.length, 1)
  assert.deepEqual(settingsCalls[0].opts, { auto: false })
  assert.equal(settingsCalls[0].fiber, fakeCtx.fiber)

  assert.equal(sections.length, 1)
  const sec = sections[0]
  assert.equal(sec.name, 'user:personalization')
  assert.equal(sec.order, 20450)
  assert.equal(sec.interpolate, false)
  assert.equal(sec.replacement, hostMod.REPLACEMENT_NOTICE)
  assert.equal(sec.retirement, hostMod.RETIREMENT_NOTICE)

  // Main session receives literal text verbatim
  const mainAssembly = { session: { header: {} } }
  assert.equal(sec.text(mainAssembly), '【PERSONA_CONFIG】\nLITERAL={{cwd}}\nLANG_ZH_CN_ONLY')

  // Rewind & side sessions are NOT subagents and still receive instructions
  assert.equal(sec.text({ session: { header: { origin: 'rewind', parentSession: 's1' } } }), '【PERSONA_CONFIG】\nLITERAL={{cwd}}\nLANG_ZH_CN_ONLY')
  assert.equal(sec.text({ session: { header: { origin: 'side', parentSession: 's1' } } }), '【PERSONA_CONFIG】\nLITERAL={{cwd}}\nLANG_ZH_CN_ONLY')

  // Subagent session is skipped under main-only scope
  const subagentAssembly = { session: { header: { origin: 'subagent', parentSession: 's1' } } }
  assert.equal(sec.text(subagentAssembly), '')

  // Switching scope to global includes subagents immediately
  scope.set('global')
  assert.equal(sec.text(subagentAssembly), '【PERSONA_CONFIG】\nLITERAL={{cwd}}\nLANG_ZH_CN_ONLY')

  // Switching active preset takes effect immediately
  activePresetId.set('persona-b')
  assert.equal(sec.text(mainAssembly), 'Be concise and direct.')
  assert.equal(sec.text(subagentAssembly), 'Be concise and direct.')

  // Disabling returns empty string without losing presets
  enabled.set(false)
  assert.equal(sec.text(mainAssembly), '')

  // Whitespace-only preset returns empty string
  enabled.set(true)
  presets.set([{ id: 'persona-b', name: '空白', instructions: '   \n\t  ' }])
  assert.equal(sec.text(mainAssembly), '')

  // Cleanup disposes both registrations
  for (const dispose of effects) dispose()
  assert.equal(disposedSettings, true)
  assert.equal(disposedSection, true)
})

test('Host resolver falls back to the first preset, ignores malformed presets, and tolerates defaults', () => {
  const resolve = hostMod.resolveActiveInstructions
  assert.equal(resolve(undefined, {}), '')
  assert.equal(resolve({ enabled: true, presets: [] }, {}), '')
  assert.equal(resolve({ enabled: true, presets: 'not-an-array' }, {}), '')
  assert.equal(resolve({ enabled: true, presets: [{ id: 'a', name: 'A', instructions: 'first' }] }, { session: { header: {} } }), 'first')
  assert.equal(resolve({ enabled: true, activePresetId: 'missing', presets: [{ id: 'a', name: 'A', instructions: 'first' }, { id: 'b', name: 'B', instructions: 'second' }] }, {}), 'first')
  assert.equal(resolve({ enabled: true, presets: [null, { id: 'a', name: 'A', instructions: 'first' }], activePresetId: 'a' }, {}), 'first')
  assert.equal(resolve({ enabled: false, presets: [{ id: 'a', name: 'A', instructions: 'first' }] }, {}), '')
  assert.equal(resolve({ enabled: true, scope: 'main-only', presets: [{ id: 'a', name: 'A', instructions: 'first' }] }, { session: { header: { origin: 'subagent' } } }), '')
})

test('Client bundle loads cleanly, obeys client purity rules, aligns locales, and registers Settings slots', () => {
  const runtime = createHookRuntime()
  const { loadedDef, plugin, requiredModules } = loadClientWith(runtime)
  assert.ok(loadedDef, 'client.js did not invoke window.__ModuleLoader__.load')
  assert.equal(loadedDef.id, 'dsh-plugin-personalization-dafeiyu')
  assert.equal(typeof loadedDef.factory, 'function')
  assert.deepEqual(requiredModules, ['react'])
  assert.deepEqual([...plugin.inject], ['slots', 'locale', 'configForms'])

  const form = createFakeForm(baseConfig)
  const harness = mountSection(form)
  assert.ok(harness.registeredDicts)
  const zhKeys = Object.keys(harness.registeredDicts.dicts.zh).sort()
  const enKeys = Object.keys(harness.registeredDicts.dicts.en).sort()
  assert.deepEqual(zhKeys, enKeys)

  const sectionEntry = harness.registeredSlots.find(entry => entry.options.name === 'settings.section')
  const iconEntry = harness.registeredSlots.find(entry => entry.options.name === 'settings.section.icon')
  assert.ok(sectionEntry, 'Must register settings.section')
  assert.ok(iconEntry, 'Must register settings.section.icon')
  assert.equal(sectionEntry.options.id, 'personalization-dafeiyu')
  assert.equal(iconEntry.options.id, 'personalization-dafeiyu')
  assert.equal(sectionEntry.options.order, 5)
  assert.equal(sectionEntry.options.label(), '个性化')

  const iconEl = iconEntry.component({ size: 16, active: true })
  assert.equal(iconEl.type, 'svg')
  assert.equal(iconEl.props.width, 16)
})

test('Client shows loading and unavailable states without crashing', () => {
  for (const status of ['loading', 'unavailable']) {
    const form = createFakeForm(baseConfig)
    form.setSnapshot({ status })
    const harness = mountSection(form)
    const tree = harness.render()
    assert.equal(tree.type, 'div')
    assert.ok(textContent(tree).includes(harness.t(status === 'loading' ? 'loading' : 'unavailable')))
  }
})

test('Client adopts Host snapshots that arrive after mount or while the draft is clean', () => {
  const form = createFakeForm(baseConfig, 7)
  form.setSnapshot({ status: 'loading', value: undefined, revision: undefined })
  const harness = mountSection(form)
  let tree = harness.render()
  assert.match(textContent(tree), /正在加载个性化配置/)

  // First accepted snapshot arrives after mount; the pristine default draft must adopt it.
  const persisted = {
    ...baseConfig,
    activePresetId: 'default',
    presets: [{ id: 'default', name: '大肥鱼', instructions: '持久化的人设。' }],
  }
  form.setSnapshot({ status: 'ready', revision: 11, value: persisted })
  tree = harness.runtime.render()
  tree = harness.runtime.render()
  assert.equal(findAll(tree, node => node.type === 'textarea')[0].props.value, '持久化的人设。')

  // A later external update is also adopted while there are no local edits.
  form.setSnapshot({
    revision: 12,
    value: { ...persisted, presets: [{ id: 'default', name: '大肥鱼', instructions: '别处更新的人设。' }] },
  })
  tree = harness.runtime.render()
  tree = harness.runtime.render()
  assert.equal(findAll(tree, node => node.type === 'textarea')[0].props.value, '别处更新的人设。')

  // The next local edit fences against the newly adopted revision.
  const textarea = findAll(tree, node => node.type === 'textarea')[0]
  textarea.props.onChange({ target: { value: '本地修改。' } })
  tree = harness.runtime.render()
  tree.props.onKeyDown({ key: 's', ctrlKey: true, metaKey: false, preventDefault() {} })
  return flush().then(() => {
    assert.equal(form.calls.length, 1)
    assert.equal(form.calls[0].revision, 12)
  })
})

test('Client edits, saves atomically by Ctrl+S from anywhere on the page, and shows saved feedback', async () => {
  const form = createFakeForm(baseConfig, 7)
  const harness = mountSection(form)
  let tree = harness.render()

  // Toggle personalization off through the switch.
  let switchButton = findAll(tree, node => node.type === 'button' && node.props.role === 'switch')[0]
  assert.ok(switchButton)
  assert.equal(switchButton.props['aria-checked'], true)
  switchButton.props.onClick()
  tree = harness.runtime.render()
  switchButton = findAll(tree, node => node.type === 'button' && node.props.role === 'switch')[0]
  assert.equal(switchButton.props['aria-checked'], false)

  // Edit the instructions textarea.
  let textarea = findAll(tree, node => node.type === 'textarea')[0]
  assert.equal(textarea.props.value, 'Original persona.')
  textarea.props.onChange({ target: { value: 'Updated persona.' } })
  tree = harness.runtime.render()
  textarea = findAll(tree, node => node.type === 'textarea')[0]
  assert.equal(textarea.props.value, 'Updated persona.')
  assert.equal(form.calls.length, 0)
  assert.equal(typeof tree.props.onKeyDown, 'function', 'root page must handle Ctrl+S from anywhere')
  const dirtyStatus = findAll(tree, node => node.props.role === 'status')[0]
  assert.match(textContent(dirtyStatus), /未保存/)

  // Ctrl+S on the root element saves the whole draft with the base revision.
  let prevented = false
  tree.props.onKeyDown({ key: 's', ctrlKey: true, metaKey: false, preventDefault() { prevented = true } })
  await flush()
  assert.equal(prevented, true)
  tree = harness.runtime.render()
  assert.equal(form.calls.length, 1)
  assert.equal(form.calls[0].revision, 7)
  assert.deepEqual(JSON.parse(JSON.stringify(form.calls[0].ops)), [
    { op: 'set', path: ['enabled'], value: false },
    { op: 'set', path: ['scope'], value: 'main-only' },
    { op: 'set', path: ['activePresetId'], value: 'default' },
    { op: 'set', path: ['presets'], value: [{ id: 'default', name: '默认预设', instructions: 'Updated persona.' }] },
  ])
  assert.equal(form.getSnapshot().revision, 8)
  switchButton = findAll(tree, node => node.type === 'button' && node.props.role === 'switch')[0]
  assert.equal(switchButton.props['aria-checked'], false)
  assert.equal(findAll(tree, node => node.type === 'textarea')[0].props.value, 'Updated persona.')
  const savedStatus = findAll(tree, node => node.props.role === 'status').find(node => /已保存/.test(textContent(node)))
  assert.ok(savedStatus, 'saved feedback must be shown')
  const saveButton = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('save'))[0]
  assert.equal(saveButton.props.disabled, true)
})

test('Client keeps a staged draft and its base revision when the Host changes concurrently', async () => {
  const form = createFakeForm(baseConfig, 7)
  const harness = mountSection(form)
  let tree = harness.render()

  let textarea = findAll(tree, node => node.type === 'textarea')[0]
  textarea.props.onChange({ target: { value: 'Draft from tab A.' } })
  tree = harness.runtime.render()
  assert.equal(findAll(tree, node => node.type === 'textarea')[0].props.value, 'Draft from tab A.')

  // Another editor commits while this tab still has unsaved work.
  form.setSnapshot({
    revision: 8,
    value: { ...baseConfig, presets: [{ id: 'default', name: '默认预设', instructions: 'Committed elsewhere.' }] },
  })
  tree = harness.runtime.render()
  textarea = findAll(tree, node => node.type === 'textarea')[0]
  assert.equal(textarea.props.value, 'Draft from tab A.', 'dirty draft must survive external updates')

  // Saving uses the revision read before editing, so the conflict is reported instead of overwriting.
  const saveButton = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('save'))[0]
  saveButton.props.onClick()
  await flush()
  tree = harness.runtime.render()
  assert.equal(form.calls.length, 1)
  assert.equal(form.calls[0].revision, 7)
  assert.equal(form.getSnapshot().value.presets[0].instructions, 'Committed elsewhere.')
  assert.equal(findAll(tree, node => node.type === 'textarea')[0].props.value, 'Draft from tab A.')
  const failedStatus = findAll(tree, node => node.props.role === 'status').find(node => /未生效/.test(textContent(node)))
  assert.ok(failedStatus, 'failure feedback must be shown')
  assert.match(textContent(failedStatus), /放弃更改/)

  // Discarding adopts the latest committed configuration and unlocks the next save.
  const discardButton = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('discard'))[0]
  assert.ok(discardButton)
  discardButton.props.onClick()
  tree = harness.runtime.render()
  assert.equal(findAll(tree, node => node.type === 'textarea')[0].props.value, 'Committed elsewhere.')
})

test('Client handles preset creation, rename, duplicate, and deletion as staged draft edits', () => {
  const form = createFakeForm(baseConfig, 7)
  const harness = mountSection(form)
  let tree = harness.render()

  // Create a new preset.
  let newButton = findAll(tree, node => node.type === 'button' && textContent(node) === '+ ' + harness.t('presetNew'))[0]
  assert.ok(newButton)
  newButton.props.onClick()
  tree = harness.runtime.render()
  let input = findAll(tree, node => node.type === 'input')[0]
  assert.ok(input)
  input.props.onChange({ target: { value: '海鲜人设' } })
  tree = harness.runtime.render()
  input = findAll(tree, node => node.type === 'input')[0]
  let confirmButton = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('presetConfirm'))[0]
  confirmButton.props.onClick()
  tree = harness.runtime.render()
  let select = findAll(tree, node => node.type === 'select')[0]
  let options = findAll(select, node => node.type === 'option')
  assert.equal(options.length, 2)
  assert.match(textContent(options[1]), /海鲜人设/)
  let textarea = findAll(tree, node => node.type === 'textarea')[0]
  textarea.props.onChange({ target: { value: '爱吃米饭。' } })
  tree = harness.runtime.render()
  let saveButton = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('save'))[0]
  assert.equal(saveButton.props.disabled, false, 'draft edits unlock Save')

  // Duplicate the active preset.
  const duplicateButton = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('presetDuplicate'))[0]
  duplicateButton.props.onClick()
  tree = harness.runtime.render()
  select = findAll(tree, node => node.type === 'select')[0]
  options = findAll(select, node => node.type === 'option')
  assert.equal(options.length, 3)
  assert.match(textContent(options[2]), /海鲜人设/)
  assert.equal(findAll(tree, node => node.type === 'textarea')[0].props.value, '爱吃米饭。')

  // Rename the active duplicate.
  const renameButton = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('presetRename'))[0]
  renameButton.props.onClick()
  tree = harness.runtime.render()
  input = findAll(tree, node => node.type === 'input')[0]
  input.props.onChange({ target: { value: '干饭人设' } })
  tree = harness.runtime.render()
  confirmButton = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('presetConfirm'))[0]
  confirmButton.props.onClick()
  tree = harness.runtime.render()
  select = findAll(tree, node => node.type === 'select')[0]
  options = findAll(select, node => node.type === 'option')
  assert.match(textContent(options[2]), /干饭人设/)

  // Deleting the last remaining backup is disabled only when one preset remains; here we delete down to one.
  let deleteButton = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('presetDelete'))[0]
  deleteButton.props.onClick()
  tree = harness.runtime.render()
  let deleteConfirm = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('presetDeleteAction'))[0]
  deleteConfirm.props.onClick()
  tree = harness.runtime.render()
  assert.equal(findAll(findAll(tree, node => node.type === 'select')[0], node => node.type === 'option').length, 2)

  deleteButton = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('presetDelete'))[0]
  deleteButton.props.onClick()
  tree = harness.runtime.render()
  deleteConfirm = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('presetDeleteAction'))[0]
  deleteConfirm.props.onClick()
  tree = harness.runtime.render()
  select = findAll(tree, node => node.type === 'select')[0]
  assert.equal(findAll(select, node => node.type === 'option').length, 1)
  deleteButton = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('presetDelete'))[0]
  assert.equal(deleteButton.props.disabled, true)
  assert.equal(form.calls.length, 0, 'preset workflows must remain staged until Save')

  // Nothing is persisted until Save; deleting every draft edit returns to the committed values.
  saveButton = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('save'))[0]
  assert.equal(saveButton.props.disabled, true)
  assert.equal(form.calls.length, 0)
})

test('Client locks every draft-editing entry point while a save is in flight and fences the next save correctly', async () => {
  const form = createFakeForm(baseConfig, 7)
  const baseMutate = form.mutate.bind(form)
  let releaseSave
  let holdNext = true
  form.mutate = (ops, revision) => {
    if (!holdNext) return baseMutate(ops, revision)
    holdNext = false
    return new Promise((resolve) => {
      releaseSave = () => resolve(baseMutate(ops, revision))
    })
  }
  const harness = mountSection(form)
  let tree = harness.render()

  const newButton = findAll(tree, node => node.type === 'button' && textContent(node) === '+ ' + harness.t('presetNew'))[0]
  newButton.props.onClick()
  tree = harness.runtime.render()
  let input = findAll(tree, node => node.type === 'input')[0]
  assert.ok(input)
  assert.ok(typeof input.props['aria-label'] === 'string' && input.props['aria-label'].length > 0, 'inline name input needs an accessible name')
  assert.equal(input.props['aria-invalid'], false)

  const textarea = findAll(tree, node => node.type === 'textarea')[0]
  textarea.props.onChange({ target: { value: '保存中的草稿' } })
  tree = harness.runtime.render()
  tree.props.onKeyDown({ key: 's', ctrlKey: true, metaKey: false, preventDefault() {} })
  tree = harness.runtime.render()
  assert.ok(releaseSave, 'mutate should be pending')

  const switchButton = findAll(tree, node => node.type === 'button' && node.props.role === 'switch')[0]
  assert.equal(switchButton.props.disabled, true)
  assert.equal(findAll(tree, node => node.type === 'textarea')[0].props.disabled, true)
  input = findAll(tree, node => node.type === 'input')[0]
  assert.ok(input)
  assert.equal(input.props.disabled, true, 'inline name input must be disabled while saving')
  const confirm = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('presetConfirm'))[0]
  assert.equal(confirm.props.disabled, true, 'inline confirm must be disabled while saving')
  const savingButton = findAll(tree, node => node.type === 'button' && textContent(node) === harness.t('saving'))[0]
  assert.ok(savingButton)
  assert.equal(savingButton.props.disabled, true)
  const radios = findAll(tree, node => node.type === 'button' && node.props.role === 'radio')
  assert.ok(radios.every(button => button.props.disabled === true))

  releaseSave()
  await flush()
  tree = harness.runtime.render()
  assert.equal(form.calls.length, 1)
  assert.equal(form.calls[0].revision, 7)
  assert.equal(form.getSnapshot().revision, 8)

  const nextTextarea = findAll(tree, node => node.type === 'textarea')[0]
  nextTextarea.props.onChange({ target: { value: '保存后的新草稿' } })
  tree = harness.runtime.render()
  tree.props.onKeyDown({ key: 's', ctrlKey: true, metaKey: false, preventDefault() {} })
  await flush()
  assert.equal(form.calls.length, 2)
  assert.equal(form.calls[1].revision, 8)
})

test('Client scope radio group supports arrow keys and a roving tab stop', () => {
  const form = createFakeForm(baseConfig, 7)
  const harness = mountSection(form)
  let tree = harness.render()
  const radios = () => findAll(tree, node => node.type === 'button' && node.props.role === 'radio')
  let buttons = radios()
  assert.equal(buttons.length, 2)
  assert.equal(buttons[0].props['aria-checked'], true)
  assert.equal(buttons[0].props.tabIndex, 0)
  assert.equal(buttons[1].props.tabIndex, -1)
  assert.equal(typeof buttons[0].props.onKeyDown, 'function')

  let prevented = false
  buttons[0].props.onKeyDown({ key: 'ArrowRight', preventDefault() { prevented = true } })
  tree = harness.runtime.render()
  buttons = radios()
  assert.equal(prevented, true)
  assert.equal(buttons[0].props['aria-checked'], false)
  assert.equal(buttons[1].props['aria-checked'], true)
  assert.equal(buttons[0].props.tabIndex, -1)
  assert.equal(buttons[1].props.tabIndex, 0)

  buttons[1].props.onKeyDown({ key: 'ArrowLeft', preventDefault() {} })
  tree = harness.runtime.render()
  buttons = radios()
  assert.equal(buttons[0].props['aria-checked'], true)
  assert.equal(buttons[1].props['aria-checked'], false)
  assert.equal(form.calls.length, 0, 'arrow navigation only changes the staged draft')
})

test('Client form controls keep visible theme focus rings', () => {
  for (const selector of ['.dsh-pers-select:focus-visible', '.dsh-pers-input:focus-visible', '.dsh-pers-textarea:focus-visible']) {
    const start = clientSource.indexOf(selector)
    assert.ok(start >= 0, 'missing focus rule for ' + selector)
    const end = clientSource.indexOf('}', start)
    const block = clientSource.slice(start, end + 1)
    assert.doesNotMatch(block, /outline:\s*none/)
    assert.match(block, /outline:\s*var\(--dsw-focus-ring-width/)
  }
  assert.doesNotMatch(clientSource, /outline:\s*none/)
})

test('Client styles reference tokens from the DSH 0.3.0-rc.2 theme contract only', () => {
  const used = [...new Set([...clientSource.matchAll(/--dsw-[a-z0-9-]+/g)].map(match => match[0]))].sort()
  const allowed = new Set([
    '--dsw-alias-bg-layer-1',
    '--dsw-alias-bg-layer-2',
    '--dsw-alias-bg-layer-3',
    '--dsw-alias-border-l2',
    '--dsw-alias-border-l3',
    '--dsw-alias-border-l4',
    '--dsw-alias-brand-primary',
    '--dsw-alias-button-primary-fill',
    '--dsw-alias-button-primary-hover',
    '--dsw-alias-interactive-bg-hover',
    '--dsw-alias-interactive-bg-hover-danger',
    '--dsw-alias-label-primary',
    '--dsw-alias-label-primary-foreground',
    '--dsw-alias-label-secondary',
    '--dsw-alias-label-tertiary',
    '--dsw-alias-settings-card-fill',
    '--dsw-alias-settings-card-stroke',
    '--dsw-alias-state-business-primary',
    '--dsw-alias-state-error-primary',
    '--dsw-alias-switch-thumb',
    '--dsw-elevation-soft',
    '--dsw-focus-ring-color',
    '--dsw-focus-ring-width',
    '--dsw-radius-lg',
    '--dsw-radius-md',
    '--dsw-radius-sm',
    '--dsw-radius-xl',
  ])
  for (const token of used) {
    assert.ok(allowed.has(token), 'Unknown or removed theme token: ' + token)
  }
  assert.ok(!used.includes('--dsw-alias-bg-layer-4'))
  assert.ok(!used.includes('--dsw-alias-label-error'))
})
