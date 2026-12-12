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
 * Tail placement right after `DEPLOYMENT_PERSONA_SUFFIX` (10200).
 * Keeps every built-in Harness identity, tool policy, and runtime section
 * byte-identical ahead of user edits so prefix KV caching stays warm.
 */
export const SECTION_ORDER = 10250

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
  enabled: z.boolean().default(true).volatile(),
  scope: z.union(['main-only', 'global']).default('main-only').volatile(),
  activePresetId: z.string().default('default').volatile(),
  presets: z.array(PresetSchema).default(DEFAULT_PRESETS).volatile(),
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
        order: SECTION_ORDER,
        interpolate: false,
        text: (assembly) => resolveActiveInstructions(config, assembly),
        replacement: 'The user updated their personalization instructions. Follow the updated instructions below from this point onward.',
        retirement: 'The user disabled or cleared their personalization instructions.',
      }),
      'personalization-dafeiyu: system prompt section',
    )
  })
}
