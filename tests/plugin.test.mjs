import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import module from 'node:module'
import { fileURLToPath } from 'node:url'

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

function createVolatile(initial) {
  let current = initial
  return {
    get: () => current,
    set: (next) => { current = next },
  }
}

test('manifest, locales, patch, and icon follow DSH bundle specification', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'dsh-plugin-personalization-dafeiyu')
  assert.equal(pkg.license, 'MIT')
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.engines?.dsh, '^0.3.0-rc.1')
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(pkg.dsh?.client?.platform, 'web')
  assert.equal(pkg.dsh?.client?.immediately, true)
  assert.ok(Array.isArray(pkg.dsh?.client?.inject))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-locale'))
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-settings'))

  for (const [key, rel] of Object.entries(pkg.exports)) {
    if (rel.includes('*')) continue
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Missing export target for ${key}: ${rel}`)
  }

  for (const entry of pkg.files) {
    if (entry.includes('*')) continue
    assert.ok(fs.existsSync(path.join(ROOT, entry)), `Missing packaged file: ${entry}`)
  }

  const patchYml = fs.readFileSync(path.join(ROOT, 'cordis.patch.yml'), 'utf8')
  assert.match(patchYml, /id:\s*personalization-dafeiyu/)
  assert.match(patchYml, /name:\s*['"]?dsh-plugin-personalization-dafeiyu['"]?/)

  for (const loc of ['en', 'zh']) {
    const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'locale', `${loc}.json`), 'utf8'))
    assert.ok(typeof data.meta?.title === 'string' && data.meta.title.length > 0)
    assert.ok(typeof data.meta?.description === 'string' && data.meta.description.length > 20)
    assert.equal(data.meta?.detail, undefined)
  }

  const svgBuf = fs.readFileSync(path.join(ROOT, 'icon.svg'))
  assert.ok(svgBuf.byteLength > 0 && svgBuf.byteLength <= 256 * 1024)
  const svg = svgBuf.toString('utf8')
  assert.match(svg, /width="36"\s+height="36"\s+viewBox="0 0 36 36"/)
  assert.doesNotMatch(svg, /<(script|style|text|image|foreignObject)\b/i)
})

test('Host Config schema marks all user-facing fields as volatile', () => {
  const dict = hostMod.Config.dict
  for (const field of ['enabled', 'scope', 'activePresetId', 'presets']) {
    assert.ok(dict[field], `Missing config field: ${field}`)
    assert.equal(dict[field].meta.volatile, true, `Field ${field} must be volatile`)
  }
})

test('Host plugin injects tail section with KV-cache-safe order, literal text, preset switching, and scope filtering', () => {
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
  assert.equal(sec.order, 10250)
  assert.equal(sec.interpolate, false)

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

test('Client bundle loads cleanly, obeys client purity rules, aligns locales, and registers Settings slots', async () => {
  const source = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
  let loadedDef = null

  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(def) { loadedDef = def },
      },
    },
  }
  vm.runInNewContext(source, sandbox, { filename: 'client.js' })

  assert.ok(loadedDef, 'client.js did not invoke window.__ModuleLoader__.load')
  assert.equal(loadedDef.id, 'dsh-plugin-personalization-dafeiyu')
  assert.equal(typeof loadedDef.factory, 'function')

  // Enforce client purity: only 'react' may be required
  const requiredModules = []
  const fakeReact = {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children }
    },
    useState(init) {
      const value = typeof init === 'function' ? init() : init
      return [value, () => {}]
    },
    useEffect() {},
    useRef(init) { return { current: init } },
    useMemo(fn) { return fn() },
  }

  const plugin = loadedDef.factory((specifier) => {
    requiredModules.push(specifier)
    if (specifier !== 'react') {
      throw new Error(`Forbidden client require: ${specifier}`)
    }
    return fakeReact
  })

  assert.deepEqual(requiredModules, ['react'])
  assert.deepEqual([...plugin.inject], ['slots', 'locale', 'configForms'])

  // Wire fake client context
  let registeredDicts = null
  const registeredSlots = []
  const mutateCalls = []
  const fakeForm = {
    getSnapshot: () => ({
      status: 'ready',
      writable: true,
      revision: 7,
      value: {
        enabled: true,
        scope: 'main-only',
        activePresetId: 'default',
        presets: [{ id: 'default', name: '默认预设', instructions: 'Hello' }],
      },
    }),
    subscribe: () => () => {},
    async mutate(ops, revision) {
      mutateCalls.push({ ops, revision })
      return true
    },
  }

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
        return fakeForm
      },
      whileServed(ids, cb) {
        assert.deepEqual([...ids], ['personalization-dafeiyu'])
        return cb(new Set(ids))
      },
    },
    slots: {
      inject(slotName, cb) {
        return cb()
      },
      register(options, component) {
        registeredSlots.push({ options, component })
        return () => {}
      },
    },
  }

  plugin.apply(ctx)

  // Verify locale parity between zh and en
  assert.ok(registeredDicts)
  const zhKeys = Object.keys(registeredDicts.dicts.zh).sort()
  const enKeys = Object.keys(registeredDicts.dicts.en).sort()
  assert.deepEqual(zhKeys, enKeys)

  // Verify settings.section and settings.section.icon registrations
  const sectionEntry = registeredSlots.find(s => s.options.name === 'settings.section')
  const iconEntry = registeredSlots.find(s => s.options.name === 'settings.section.icon')
  assert.ok(sectionEntry, 'Must register settings.section')
  assert.ok(iconEntry, 'Must register settings.section.icon')
  assert.equal(sectionEntry.options.id, 'personalization-dafeiyu')
  assert.equal(iconEntry.options.id, 'personalization-dafeiyu')
  assert.equal(sectionEntry.options.order, 5)
  assert.equal(sectionEntry.options.label(), '个性化')

  // Render icon component
  const iconEl = iconEntry.component({ size: 16, active: true })
  assert.equal(iconEl.type, 'svg')
  assert.equal(iconEl.props.width, 16)

  // Render section component in loading, unavailable, and ready states
  const injected = sectionEntry.options.inject()
  const t = (key) => registeredDicts.dicts.zh[key] ?? key

  const loadingTree = sectionEntry.component({
    t,
    useForm: (sel) => sel({ status: 'loading' }),
    saveConfig: injected.saveConfig,
    close: () => {},
  })
  assert.equal(loadingTree.type, 'div')

  const unavailableTree = sectionEntry.component({
    t,
    useForm: (sel) => sel({ status: 'unavailable' }),
    saveConfig: injected.saveConfig,
    close: () => {},
  })
  assert.equal(unavailableTree.type, 'div')

  const readyTree = sectionEntry.component({
    t,
    useForm: (sel) => sel(fakeForm.getSnapshot()),
    saveConfig: injected.saveConfig,
    close: () => {},
  })
  assert.equal(readyTree.type, 'div')

  // Verify saveConfig dispatches atomic mutate with expectedRevision
  const nextPayload = {
    enabled: true,
    scope: 'global',
    activePresetId: 'p2',
    presets: [
      { id: 'default', name: '默认预设', instructions: '' },
      { id: 'p2', name: '冷静架构师', instructions: 'Direct and precise.' },
    ],
  }
  const ok = await injected.saveConfig(nextPayload, 7)
  assert.equal(ok, true)
  assert.equal(mutateCalls.length, 1)
  assert.equal(mutateCalls[0].revision, 7)
  assert.deepEqual(JSON.parse(JSON.stringify(mutateCalls[0].ops)), [
    { op: 'set', path: ['enabled'], value: true },
    { op: 'set', path: ['scope'], value: 'global' },
    { op: 'set', path: ['activePresetId'], value: 'p2' },
    { op: 'set', path: ['presets'], value: nextPayload.presets },
  ])
})
