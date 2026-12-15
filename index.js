/**
 * DeepSeek Harness personalization plugin (Host half).
 *
 * Injects the active user-authored persona / preference instructions as a
 * tail system-prompt section (order 10250, after all built-in guidance and
 * deployment suffix) with `interpolate: false` so literal braces and custom
 * tags never break prompt assembly and the reusable prefix KV cache remains
 * intact across edits and sessions.
 */

import z from '@deepseek-ai/schemastery'

export const name = 'personalization-dafeiyu'

/** Stable system-prompt section identity across updates, resume, and forks. */
export const SECTION_NAME = 'user:personalization'

/**
 * Default tail placement right after `DEPLOYMENT_PERSONA_SUFFIX` (10200).
 * Keeps every built-in Harness identity, tool policy, and runtime section
 * byte-identical ahead of user edits so prefix KV caching stays warm.
 *
 * At activation `resolveSectionOrder` asks the runtime for the current suffix
 * order and adds `SECTION_ORDER_GAP`, so a future reallocation of built-in
 * sections keeps personalization at the tail. This constant is the fallback
 * for runtimes without `getSectionOrder`.
 */
export const SECTION_ORDER = 10250

/** Distance kept between the runtime's deployment persona suffix and this section. */
export const SECTION_ORDER_GAP = 50

/**
 * Notice prepended to an update. The replacement text is static in the current
 * prompt API, so it must stay truthful both when new instructions follow and
 * when the tail becomes empty because personalization was turned off or cleared.
 */
export const REPLACEMENT_NOTICE = 'The user updated their personalization instructions. From this point onward, follow any personalization instructions shown below; if none are shown, earlier personalization instructions no longer apply.'

/** Notice sent when the plugin registration itself is disposed or unloaded. */
export const RETIREMENT_NOTICE = 'Personalization is no longer active. Earlier personalization instructions no longer apply.'

export const DEFAULT_PRESETS = [
  {
    id: 'default',
    name: '默认预设',
    instructions: '',
  },
]

const PresetSchema = z.object({
  id: z.string().required(),
  name: z.string().required(),
  instructions: z.string().default(''),
})

export const Config = z.object({
  enabled: z.boolean().default(true).description('Inject the active personalization preset into prompts. Saved presets stay intact when off.').volatile(),
  scope: z.union(['main-only', 'global']).default('main-only').description('Where to inject: main-only skips delegated subagent sessions; global includes them.').volatile(),
  activePresetId: z.string().default('default').description('ID of the preset selected for injection.').volatile(),
  presets: z.array(PresetSchema).default(DEFAULT_PRESETS).description('Saved persona presets: a stable id, a display name, and literal instruction text.').volatile(),
})

function readVolatile(value, fallback) {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') {
    const current = value.get()
    return current === undefined ? fallback : current
  }
  return value === undefined ? fallback : value
}

/**
 * Determine whether an AssembleContext belongs to a delegated subagent.
 * Uses `session.header.origin === 'subagent'` per `@deepseek-ai/dsh-session`
 * so forked/rewound/side main sessions are not misclassified.
 */
export function isSubagentAssembly(assembly) {
  return assembly?.session?.header?.origin === 'subagent'
}

/**
 * Place the section right after the runtime's deployment persona suffix.
 * Falls back to the published default when the runtime does not expose the
 * order lookup or returns a non-finite value.
 * @param {object | undefined} systemPrompt the injected systemPrompt service.
 * @returns {number} numeric prompt-section sort order.
 */
export function resolveSectionOrder(systemPrompt) {
  const suffixOrder = systemPrompt?.getSectionOrder?.('DEPLOYMENT_PERSONA_SUFFIX')
  return Number.isFinite(suffixOrder) ? suffixOrder + SECTION_ORDER_GAP : SECTION_ORDER
}

/**
 * Resolve the effective instruction text for one prompt assembly step.
 */
export function resolveActiveInstructions(config, assembly) {
  const enabled = Boolean(readVolatile(config?.enabled, true))
  if (!enabled) return ''

  const scope = readVolatile(config?.scope, 'main-only')
  if (scope === 'main-only' && isSubagentAssembly(assembly)) return ''

  const presets = readVolatile(config?.presets, DEFAULT_PRESETS)
  if (!Array.isArray(presets) || presets.length === 0) return ''

  const activePresetId = readVolatile(config?.activePresetId, 'default')
  const active = presets.find(item => item && item.id === activePresetId) ?? presets[0]
  const text = typeof active?.instructions === 'string' ? active.instructions : ''
  return text.trim().length > 0 ? text : ''
}

export function apply(ctx, config) {
  // This plugin ships its own dedicated Settings page (`settings.section`).
  ctx.inject(['settings'], (child) => {
    child.effect(
      () => child.settings.configure({ auto: false }, ctx.fiber),
      'personalization-dafeiyu: settings presentation',
    )
  })

  // Contribute the active personalization instructions to the system prompt tail.
  ctx.inject(['systemPrompt'], (child) => {
    child.effect(
      () => child.systemPrompt.section({
        name: SECTION_NAME,
        order: resolveSectionOrder(child.systemPrompt),
        interpolate: false,
        text: (assembly) => resolveActiveInstructions(config, assembly),
        replacement: REPLACEMENT_NOTICE,
        retirement: RETIREMENT_NOTICE,
      }),
      'personalization-dafeiyu: system prompt section',
    )
  })
}
