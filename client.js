/* global window */
/**
 * DeepSeek Harness personalization plugin (Client half).
 *
 * Registers a native "Personalization" ("个性化") section in DSH Settings
 * with switchable persona presets, main-chat vs global scope selection,
 * and KV-cache-friendly live saving through `ctx.configForms`.
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-personalization-dafeiyu',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useId, useRef, useMemo } = React

    const ENTRY_ID = 'personalization-dafeiyu'
    const SECTION_ID = 'personalization-dafeiyu'
    const LOCALE_NS = 'personalizationDafeiyu'

    const DEFAULT_PRESET = {
      id: 'default',
      name: '默认预设',
      instructions: '',
    }

    const SCOPE_VALUES = ['main-only', 'global']

    const zh = {
      nav: '个性化',
      title: '个性化',
      subtitle: '选择助手要记住的内容及其回复方式',
      loading: '正在加载个性化配置…',
      unavailable: '个性化插件当前未加载，暂时无法配置。',
      readOnly: '当前配置为只读，无法保存更改。',

      behaviorGroup: '生效方式',
      enabledLabel: '启用个性化指令',
      enabledHint: '关闭后会保留所有预设内容，不再向模型注入。',
      scopeLabel: '生效范围',
      scopeMain: '仅主对话',
      scopeGlobal: '全局（含子代理）',
      scopeMainHint: '仅对主对话生效，子代理保持默认系统提示词并复用缓存。',
      scopeGlobalHint: '对主对话以及委派出的所有子代理统一生效。',

      presetGroup: '人设预设与指令',
      presetLabel: '当前预设',
      presetNew: '新建',
      presetRename: '重命名',
      presetDuplicate: '复制',
      presetDelete: '删除',
      presetNameLabel: '预设名称',
      presetCreatePlaceholder: '输入新预设名称…',
      presetRenamePlaceholder: '输入预设名称…',
      presetNameEmpty: '预设名称不能为空。',
      presetConfirm: '确认',
      presetCancel: '取消',
      presetDeleteConfirm: '确认删除当前预设？',
      presetDeleteAction: '确认删除',
      presetCopySuffix: ' (副本)',
      presetDefaultName: '默认预设',

      instructionsLabel: '自定义指令',
      instructionsHint: '注入到系统提示词尾部，修改或切换预设不破坏前置系统 KV Cache；保存后下一轮对话生效，与工作区 AGENTS.md 共存。',
      instructionsPlaceholder: '在这里填写希望助手记住的背景信息、人设定位、称呼或回复风格……\n例如：\n- 默认使用简洁的简体中文回复\n- 给出代码前先说明思路\n- 或直接粘贴你的【PERSONA_CONFIG】配置',
      charCount: '{count} 字符',

      clearCurrent: '清空当前',
      discard: '放弃更改',
      save: '保存',
      saving: '保存中…',
      statusDirty: '有未保存的更改（Ctrl/⌘+S 保存）',
      statusSaved: '已保存，将在下一轮对话生效',
      statusSaveFailed: '保存未生效（配置可能已在别处更新，或校验未通过）。你的草稿已保留；请放弃更改以载入最新配置后再试。',
    }

    const en = {
      nav: 'Personalization',
      title: 'Personalization',
      subtitle: 'Choose what the assistant should remember and how it responds',
      loading: 'Loading personalization settings…',
      unavailable: 'The personalization plugin is not loaded right now.',
      readOnly: 'This deployment stores settings read-only.',

      behaviorGroup: 'Behavior & scope',
      enabledLabel: 'Enable personalization',
      enabledHint: 'When off, all presets are kept intact and nothing is injected into prompts.',
      scopeLabel: 'Apply scope',
      scopeMain: 'Main chat only',
      scopeGlobal: 'Global (incl. subagents)',
      scopeMainHint: 'Applies to main conversations only; subagents keep their clean cacheable prompt.',
      scopeGlobalHint: 'Applies to main conversations and all delegated subagents.',

      presetGroup: 'Persona presets & instructions',
      presetLabel: 'Active preset',
      presetNew: 'New',
      presetRename: 'Rename',
      presetDuplicate: 'Duplicate',
      presetDelete: 'Delete',
      presetNameLabel: 'Preset name',
      presetCreatePlaceholder: 'New preset name…',
      presetRenamePlaceholder: 'Preset name…',
      presetNameEmpty: 'Preset name cannot be empty.',
      presetConfirm: 'Confirm',
      presetCancel: 'Cancel',
      presetDeleteConfirm: 'Delete this preset?',
      presetDeleteAction: 'Delete preset',
      presetCopySuffix: ' (Copy)',
      presetDefaultName: 'Default preset',

      instructionsLabel: 'Custom instructions',
      instructionsHint: 'Appended to the tail of the system prompt to preserve prefix KV Cache; takes effect on the next turn and coexists with workspace AGENTS.md.',
      instructionsPlaceholder: 'Describe what the assistant should remember about you, its persona, or how it should respond…\nExample:\n- Keep explanations concise\n- Prefer TypeScript over JavaScript\n- Or paste your persona config block here',
      charCount: '{count} chars',

      clearCurrent: 'Clear text',
      discard: 'Discard',
      save: 'Save',
      saving: 'Saving…',
      statusDirty: 'Unsaved changes (Ctrl/⌘+S to save)',
      statusSaved: 'Saved — active on the next turn',
      statusSaveFailed: 'Could not save changes (the settings may have changed elsewhere, or validation failed). Your draft was kept; discard it to load the latest settings, then try again.',
    }

    function normalizeConfig(raw) {
      const enabled = typeof raw?.enabled === 'boolean' ? raw.enabled : true
      const scope = raw?.scope === 'global' ? 'global' : 'main-only'
      const rawPresets = Array.isArray(raw?.presets) ? raw.presets : []
      const presets = rawPresets
        .filter(item => item && typeof item.id === 'string' && item.id.trim().length > 0)
        .map(item => ({
          id: item.id,
          name: typeof item.name === 'string' && item.name.trim().length > 0 ? item.name : item.id,
          instructions: typeof item.instructions === 'string' ? item.instructions : '',
        }))
      if (presets.length === 0) {
        presets.push({ ...DEFAULT_PRESET })
      }
      const hasActive = typeof raw?.activePresetId === 'string'
        && presets.some(item => item.id === raw.activePresetId)
      const activePresetId = hasActive ? raw.activePresetId : presets[0].id
      return { enabled, scope, activePresetId, presets }
    }

    function sameConfig(a, b) {
      if (a.enabled !== b.enabled || a.scope !== b.scope || a.activePresetId !== b.activePresetId) {
        return false
      }
      if (a.presets.length !== b.presets.length) return false
      for (let i = 0; i < a.presets.length; i += 1) {
        const pa = a.presets[i]
        const pb = b.presets[i]
        if (pa.id !== pb.id || pa.name !== pb.name || pa.instructions !== pb.instructions) {
          return false
        }
      }
      return true
    }

    function generatePresetId() {
      return `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
    }

    const STYLES = `
.dsh-pers-root {
  display: flex;
  flex-direction: column;
  gap: 20px;
  max-width: 740px;
  color: var(--dsw-alias-label-primary, inherit);
}
.dsh-pers-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dsh-pers-title {
  margin: 0;
  font-size: 18px;
  font-weight: 500;
  line-height: 26px;
  color: var(--dsw-alias-label-primary, inherit);
}
.dsh-pers-subtitle {
  margin: 0;
  font-size: 13px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary, #888);
}
.dsh-pers-notice {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-tertiary, #888);
}
.dsh-pers-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.dsh-pers-section-title {
  margin: 0;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  color: var(--dsw-alias-label-primary, inherit);
}
.dsh-pers-card {
  display: flex;
  flex-direction: column;
  border-radius: var(--dsw-radius-xl, 12px);
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.2)));
  background: var(--dsw-alias-settings-card-fill, transparent);
  padding: 4px 16px;
}
.dsh-pers-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px 0;
  flex-wrap: wrap;
}
.dsh-pers-row + .dsh-pers-row {
  border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.2));
}
.dsh-pers-row-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1 1 220px;
  min-width: 0;
}
.dsh-pers-label {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--dsw-alias-label-primary, inherit);
}
.dsh-pers-hint {
  margin: 0;
  font-size: 12px;
  line-height: 18px;
  color: var(--dsw-alias-label-secondary, #888);
}
.dsh-pers-switch {
  box-sizing: border-box;
  position: relative;
  display: inline-flex;
  align-items: center;
  width: 36px;
  height: 20px;
  padding: 2px;
  border: none;
  border-radius: 999px;
  background: var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.4));
  cursor: pointer;
  flex: none;
  transition: background-color 120ms ease;
}
.dsh-pers-switch[aria-checked='true'] {
  background: var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary, #4d6bfe));
}
.dsh-pers-switch:disabled {
  opacity: 0.5;
  cursor: default;
}
.dsh-pers-switch:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4d6bfe));
  outline-offset: 2px;
}
.dsh-pers-switch-thumb {
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--dsw-alias-label-primary-foreground, #fff);
  transform: translateX(0);
  transition: transform 120ms ease;
}
.dsh-pers-switch[aria-checked='false'] .dsh-pers-switch-thumb {
  background: var(--dsw-alias-switch-thumb, #fff);
}
.dsh-pers-switch[aria-checked='true'] .dsh-pers-switch-thumb {
  transform: translateX(16px);
}
.dsh-pers-segmented {
  display: inline-flex;
  align-items: center;
  padding: 4px;
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12));
  gap: 2px;
  flex-wrap: wrap;
}
.dsh-pers-seg-btn {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: var(--dsw-radius-sm, 6px);
  height: 28px;
  padding: 0 12px;
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
  background: transparent;
  color: var(--dsw-alias-label-secondary, #888);
  transition: background-color 120ms ease, color 120ms ease;
}
.dsh-pers-seg-btn[aria-checked='true'] {
  background: var(--dsw-alias-bg-layer-1, #fff);
  box-shadow: var(--dsw-elevation-soft, 0 1px 2px rgba(0, 0, 0, 0.08));
  color: var(--dsw-alias-label-primary, inherit);
}
.dsh-pers-seg-btn:disabled {
  opacity: 0.4;
  cursor: default;
}
.dsh-pers-seg-btn:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4d6bfe));
  outline-offset: 1px;
}
.dsh-pers-block {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 0;
}
.dsh-pers-block + .dsh-pers-block {
  border-top: 0.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.2));
}
.dsh-pers-preset-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.dsh-pers-select {
  flex: 1 1 200px;
  min-width: 160px;
  height: 34px;
  padding: 0 10px;
  border: 0.5px solid var(--dsw-alias-border-l4, rgba(128, 128, 128, 0.35));
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-layer-3, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
}
.dsh-pers-select:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4d6bfe));
  outline-offset: 1px;
  border-color: var(--dsw-alias-state-business-primary, #4d6bfe);
}
.dsh-pers-select:disabled {
  opacity: 0.5;
  cursor: default;
}
.dsh-pers-btn-group {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.dsh-pers-inline-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding: 8px 10px;
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-layer-1, rgba(128, 128, 128, 0.08));
  border: 0.5px solid var(--dsw-alias-border-l2, rgba(128, 128, 128, 0.2));
}
.dsh-pers-input {
  flex: 1 1 180px;
  min-width: 140px;
  height: 30px;
  padding: 0 10px;
  border: 0.5px solid var(--dsw-alias-border-l4, rgba(128, 128, 128, 0.35));
  border-radius: var(--dsw-radius-sm, 6px);
  background: var(--dsw-alias-bg-layer-3, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font: inherit;
  font-size: 13px;
}
.dsh-pers-input:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4d6bfe));
  outline-offset: 1px;
  border-color: var(--dsw-alias-state-business-primary, #4d6bfe);
}
.dsh-pers-editor-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.dsh-pers-count {
  font-size: 12px;
  color: var(--dsw-alias-label-tertiary, #888);
  font-variant-numeric: tabular-nums;
}
.dsh-pers-textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 200px;
  padding: 12px;
  resize: vertical;
  border: 0.5px solid var(--dsw-alias-border-l4, rgba(128, 128, 128, 0.35));
  border-radius: var(--dsw-radius-md, 8px);
  background: var(--dsw-alias-bg-layer-3, transparent);
  color: var(--dsw-alias-label-primary, inherit);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
  font-size: 13px;
  line-height: 1.6;
}
.dsh-pers-textarea::placeholder {
  color: var(--dsw-alias-label-tertiary, #888);
}
.dsh-pers-textarea:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4d6bfe));
  outline-offset: 1px;
  border-color: var(--dsw-alias-state-business-primary, #4d6bfe);
}
.dsh-pers-textarea:disabled {
  opacity: 0.55;
  cursor: default;
}
.dsh-pers-btn {
  appearance: none;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0 12px;
  border-radius: var(--dsw-radius-md, 8px);
  border: 0.5px solid transparent;
  font: inherit;
  font-size: 12px;
  line-height: 1.4;
  cursor: pointer;
  background: transparent;
  color: var(--dsw-alias-label-primary, inherit);
}
.dsh-pers-btn:disabled {
  opacity: 0.4;
  cursor: default;
}
.dsh-pers-btn:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary, #4d6bfe));
  outline-offset: 1px;
}
.dsh-pers-btn-outline {
  border-color: var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.3));
}
.dsh-pers-btn-outline:hover:not(:disabled),
.dsh-pers-btn-ghost:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover, rgba(128, 128, 128, 0.12));
}
.dsh-pers-btn-danger {
  color: var(--dsw-alias-state-error-primary, #e5484d);
  border-color: var(--dsw-alias-border-l3, rgba(128, 128, 128, 0.3));
}
.dsh-pers-btn-danger:hover:not(:disabled) {
  background: var(--dsw-alias-interactive-bg-hover-danger, rgba(229, 72, 77, 0.1));
}
.dsh-pers-btn-primary {
  height: 32px;
  padding: 0 16px;
  font-size: 13px;
  font-weight: 500;
  background: var(--dsw-alias-button-primary-fill, var(--dsw-alias-label-primary, #4d6bfe));
  color: var(--dsw-alias-label-primary-foreground, var(--dsw-alias-bg-layer-1, #fff));
}
.dsh-pers-btn-primary:hover:not(:disabled) {
  background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-button-primary-fill, #3b58e8));
}
.dsh-pers-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding-top: 4px;
}
.dsh-pers-status {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--dsw-alias-label-secondary, #888);
  flex: 1 1 180px;
  min-width: 0;
}
.dsh-pers-status-error {
  color: var(--dsw-alias-state-error-primary, #e5484d);
}
@media (prefers-reduced-motion: reduce) {
  .dsh-pers-switch,
  .dsh-pers-switch-thumb,
  .dsh-pers-seg-btn {
    transition: none;
  }
}
`

    function PersonalizationNavIcon(props) {
      const size = typeof props?.size === 'number' ? props.size : 16
      return h(
        'svg',
        {
          width: size,
          height: size,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        h('circle', { cx: 12, cy: 8.5, r: 3.5 }),
        h('path', { d: 'M5.5 19.5c.8-3.2 3.3-5 6.5-5s5.7 1.8 6.5 5' }),
        h('path', { d: 'M18.5 4.5v3M17 6h3' }),
      )
    }

    function PersonalizationSection(props) {
      const { t, saveConfig } = props
      const snapshot = props.useForm(state => state)
      const generatedId = useId()
      const idPrefix = 'dsh-pers-' + (String(generatedId).replace(/[^a-zA-Z0-9_-]/g, '') || 'instance')
      const enabledLabelId = idPrefix + '-enabled-label'
      const scopeLabelId = idPrefix + '-scope-label'
      const presetSelectId = idPrefix + '-preset-select'
      const instructionsId = idPrefix + '-instructions'
      const nameErrorId = idPrefix + '-name-error'

      const committed = useMemo(
        () => normalizeConfig(snapshot?.value),
        [snapshot?.value],
      )

      const [draft, setDraft] = useState(committed)
      const [saving, setSaving] = useState(false)
      const [saveFeedback, setSaveFeedback] = useState(null) // null | 'saved' | 'failed'
      const [inlineMode, setInlineMode] = useState(null) // null | 'create' | 'rename' | 'delete'
      const [nameInput, setNameInput] = useState('')
      const [nameError, setNameError] = useState(null)

      const dirty = !sameConfig(draft, committed)
      const dirtyRef = useRef(dirty)
      dirtyRef.current = dirty
      // Staged-edit fence: the Host revision this draft was derived from. It must
      // not advance when another editor commits, or saving our stale draft would
      // silently overwrite that change instead of reporting a conflict.
      const baseRevisionRef = useRef(snapshot?.revision)
      const savingRef = useRef(false)
      // Last committed value this draft was known to track. Comparing the draft
      // against it (not against the freshly changed committed value) is what
      // distinguishes a pristine draft from real local edits when the Host
      // publishes a later snapshot or the first ready snapshot after mount.
      const previousCommittedRef = useRef(committed)

      // Adopt external Host updates only while the draft still matches the
      // previously committed value; preserve real unsaved edits otherwise.
      useEffect(() => {
        if (sameConfig(draft, previousCommittedRef.current)) {
          setDraft(committed)
          baseRevisionRef.current = snapshot?.revision
        }
        previousCommittedRef.current = committed
      }, [draft, committed, snapshot?.revision])

      if (!snapshot || snapshot.status === 'loading') {
        return h(
          'div',
          { className: 'dsh-pers-root' },
          h('style', null, STYLES),
          h('p', { className: 'dsh-pers-notice', role: 'status' }, t('loading')),
        )
      }

      if (snapshot.status === 'unavailable') {
        return h(
          'div',
          { className: 'dsh-pers-root' },
          h('style', null, STYLES),
          h('p', { className: 'dsh-pers-notice', role: 'status' }, t('unavailable')),
        )
      }

      const writable = Boolean(snapshot.writable)
      const disabled = !writable || saving
      const activePreset = draft.presets.find(p => p.id === draft.activePresetId) ?? draft.presets[0]

      const updateDraft = (updater) => {
        if (!dirtyRef.current) {
          // First edit of this draft: remember the revision read before editing.
          baseRevisionRef.current = snapshot?.revision
        }
        setSaveFeedback(null)
        setDraft(prev => updater(prev))
      }

      const handleToggleEnabled = () => {
        if (disabled) return
        updateDraft(prev => ({ ...prev, enabled: !prev.enabled }))
      }

      const handleScopeChange = (nextScope) => {
        if (disabled || draft.scope === nextScope) return
        updateDraft(prev => ({ ...prev, scope: nextScope }))
      }

      const handleScopeKeyDown = (event) => {
        const currentIndex = SCOPE_VALUES.indexOf(draft.scope)
        let nextIndex = currentIndex
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
          nextIndex = (currentIndex + 1) % SCOPE_VALUES.length
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
          nextIndex = (currentIndex - 1 + SCOPE_VALUES.length) % SCOPE_VALUES.length
        } else if (event.key === 'Home') {
          nextIndex = 0
        } else if (event.key === 'End') {
          nextIndex = SCOPE_VALUES.length - 1
        } else {
          return
        }
        event.preventDefault()
        const nextScope = SCOPE_VALUES[nextIndex]
        handleScopeChange(nextScope)
        if (typeof document !== 'undefined') {
          const nextButton = document.getElementById(idPrefix + '-scope-' + nextScope)
          if (nextButton && typeof nextButton.focus === 'function') nextButton.focus()
        }
      }

      const handleSelectPreset = (event) => {
        const nextId = event.target.value
        setInlineMode(null)
        setNameError(null)
        updateDraft(prev => ({ ...prev, activePresetId: nextId }))
      }

      const handleInstructionsChange = (event) => {
        const text = event.target.value
        updateDraft(prev => ({
          ...prev,
          presets: prev.presets.map(p => (
            p.id === activePreset.id ? { ...p, instructions: text } : p
          )),
        }))
      }

      const handleClearCurrent = () => {
        if (disabled || activePreset.instructions.length === 0) return
        updateDraft(prev => ({
          ...prev,
          presets: prev.presets.map(p => (
            p.id === activePreset.id ? { ...p, instructions: '' } : p
          )),
        }))
      }

      const handleOpenCreate = () => {
        setInlineMode('create')
        setNameInput('')
        setNameError(null)
      }

      const handleOpenRename = () => {
        setInlineMode('rename')
        setNameInput(activePreset.name)
        setNameError(null)
      }

      const handleDuplicate = () => {
        if (disabled) return
        const nextId = generatePresetId()
        const copy = {
          id: nextId,
          name: `${activePreset.name}${t('presetCopySuffix')}`,
          instructions: activePreset.instructions,
        }
        setInlineMode(null)
        setNameError(null)
        updateDraft(prev => ({
          ...prev,
          activePresetId: nextId,
          presets: [...prev.presets, copy],
        }))
      }

      const handleOpenDelete = () => {
        if (disabled || draft.presets.length <= 1) return
        setInlineMode('delete')
        setNameError(null)
      }

      const handleCancelInline = () => {
        setInlineMode(null)
        setNameError(null)
      }

      const handleConfirmName = () => {
        if (disabled) return
        const trimmed = nameInput.trim()
        if (trimmed.length === 0) {
          setNameError(t('presetNameEmpty'))
          return
        }
        if (inlineMode === 'create') {
          const nextId = generatePresetId()
          updateDraft(prev => ({
            ...prev,
            activePresetId: nextId,
            presets: [...prev.presets, { id: nextId, name: trimmed, instructions: '' }],
          }))
        } else if (inlineMode === 'rename') {
          updateDraft(prev => ({
            ...prev,
            presets: prev.presets.map(p => (
              p.id === activePreset.id ? { ...p, name: trimmed } : p
            )),
          }))
        }
        setInlineMode(null)
        setNameError(null)
      }

      const handleConfirmDelete = () => {
        if (disabled || draft.presets.length <= 1) return
        const idx = draft.presets.findIndex(p => p.id === activePreset.id)
        const nextPresets = draft.presets.filter(p => p.id !== activePreset.id)
        const fallback = nextPresets[Math.max(0, idx - 1)] ?? nextPresets[0]
        setInlineMode(null)
        updateDraft(prev => ({
          ...prev,
          activePresetId: fallback.id,
          presets: nextPresets,
        }))
      }

      const handleDiscard = () => {
        if (saving) return
        setInlineMode(null)
        setNameError(null)
        setSaveFeedback(null)
        setDraft(committed)
        baseRevisionRef.current = snapshot?.revision
      }

      const handleSave = async () => {
        if (disabled || !dirty || savingRef.current) return
        savingRef.current = true
        setSaving(true)
        setSaveFeedback(null)
        try {
          const accepted = await saveConfig(draft, baseRevisionRef.current ?? snapshot?.revision)
          setSaveFeedback(accepted ? 'saved' : 'failed')
        } catch (_error) {
          setSaveFeedback('failed')
        } finally {
          savingRef.current = false
          setSaving(false)
        }
      }

      const handleRootKeyDown = (event) => {
        if ((event.ctrlKey || event.metaKey) && !event.altKey && String(event.key).toLowerCase() === 's') {
          event.preventDefault()
          void handleSave()
        }
      }

      const handleNameInputKeyDown = (event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          handleConfirmName()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          handleCancelInline()
        }
      }

      let statusText = ''
      let statusIsError = false
      if (!writable) {
        statusText = t('readOnly')
      } else if (saveFeedback === 'failed') {
        statusText = t('statusSaveFailed')
        statusIsError = true
      } else if (dirty) {
        statusText = t('statusDirty')
      } else if (saveFeedback === 'saved') {
        statusText = t('statusSaved')
      }

      const countText = t('charCount').replace('{count}', String(activePreset.instructions.length))

      return h(
        'div',
        { className: 'dsh-pers-root', onKeyDown: handleRootKeyDown },
        h('style', null, STYLES),

        // Page Header
        h(
          'div',
          { className: 'dsh-pers-header' },
          h('h2', { className: 'dsh-pers-title' }, t('title')),
          h('p', { className: 'dsh-pers-subtitle' }, t('subtitle')),
        ),

        // Behavior & Scope Card
        h(
          'div',
          { className: 'dsh-pers-section' },
          h('p', { className: 'dsh-pers-section-title' }, t('behaviorGroup')),
          h(
            'div',
            { className: 'dsh-pers-card' },
            // Enable toggle row
            h(
              'div',
              { className: 'dsh-pers-row' },
              h(
                'div',
                { className: 'dsh-pers-row-text' },
                h('span', { className: 'dsh-pers-label', id: enabledLabelId }, t('enabledLabel')),
                h('p', { className: 'dsh-pers-hint' }, t('enabledHint')),
              ),
              h(
                'button',
                {
                  type: 'button',
                  role: 'switch',
                  'aria-checked': draft.enabled,
                  'aria-labelledby': enabledLabelId,
                  className: 'dsh-pers-switch',
                  disabled,
                  onClick: handleToggleEnabled,
                },
                h('span', { className: 'dsh-pers-switch-thumb' }),
              ),
            ),

            // Scope selector row
            h(
              'div',
              { className: 'dsh-pers-row' },
              h(
                'div',
                { className: 'dsh-pers-row-text' },
                h('span', { className: 'dsh-pers-label', id: scopeLabelId }, t('scopeLabel')),
                h(
                  'p',
                  { className: 'dsh-pers-hint' },
                  draft.scope === 'global' ? t('scopeGlobalHint') : t('scopeMainHint'),
                ),
              ),
              h(
                'div',
                {
                  className: 'dsh-pers-segmented',
                  role: 'radiogroup',
                  'aria-labelledby': scopeLabelId,
                },
                h(
                  'button',
                  {
                    type: 'button',
                    id: idPrefix + '-scope-main-only',
                    role: 'radio',
                    'aria-checked': draft.scope === 'main-only',
                    tabIndex: draft.scope === 'main-only' ? 0 : -1,
                    className: 'dsh-pers-seg-btn',
                    disabled,
                    onClick: () => handleScopeChange('main-only'),
                    onKeyDown: handleScopeKeyDown,
                  },
                  t('scopeMain'),
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    id: idPrefix + '-scope-global',
                    role: 'radio',
                    'aria-checked': draft.scope === 'global',
                    tabIndex: draft.scope === 'global' ? 0 : -1,
                    className: 'dsh-pers-seg-btn',
                    disabled,
                    onClick: () => handleScopeChange('global'),
                    onKeyDown: handleScopeKeyDown,
                  },
                  t('scopeGlobal'),
                ),
              ),
            ),
          ),
        ),

        // Presets & Instructions Card
        h(
          'div',
          { className: 'dsh-pers-section' },
          h('p', { className: 'dsh-pers-section-title' }, t('presetGroup')),
          h(
            'div',
            { className: 'dsh-pers-card' },

            // Preset dropdown & actions
            h(
              'div',
              { className: 'dsh-pers-block' },
              h('label', { className: 'dsh-pers-label', htmlFor: presetSelectId }, t('presetLabel')),
              h(
                'div',
                { className: 'dsh-pers-preset-bar' },
                h(
                  'select',
                  {
                    id: presetSelectId,
                    className: 'dsh-pers-select',
                    value: activePreset.id,
                    disabled,
                    onChange: handleSelectPreset,
                  },
                  draft.presets.map(preset => h(
                    'option',
                    { key: preset.id, value: preset.id },
                    preset.name,
                  )),
                ),
                h(
                  'div',
                  { className: 'dsh-pers-btn-group' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-pers-btn dsh-pers-btn-outline',
                      disabled,
                      onClick: handleOpenCreate,
                    },
                    `+ ${t('presetNew')}`,
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-pers-btn dsh-pers-btn-outline',
                      disabled,
                      onClick: handleOpenRename,
                    },
                    t('presetRename'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-pers-btn dsh-pers-btn-outline',
                      disabled,
                      onClick: handleDuplicate,
                    },
                    t('presetDuplicate'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-pers-btn dsh-pers-btn-danger',
                      disabled: disabled || draft.presets.length <= 1,
                      onClick: handleOpenDelete,
                    },
                    t('presetDelete'),
                  ),
                ),
              ),

              // Inline create / rename bar
              (inlineMode === 'create' || inlineMode === 'rename')
                ? h(
                  'div',
                  { className: 'dsh-pers-inline-bar' },
                  h('input', {
                    type: 'text',
                    className: 'dsh-pers-input',
                    value: nameInput,
                    autoFocus: true,
                    disabled,
                    'aria-label': t('presetNameLabel'),
                    'aria-invalid': Boolean(nameError),
                    'aria-describedby': nameError ? nameErrorId : undefined,
                    placeholder: inlineMode === 'create'
                      ? t('presetCreatePlaceholder')
                      : t('presetRenamePlaceholder'),
                    onChange: (event) => {
                      if (disabled) return
                      setNameInput(event.target.value)
                      if (nameError) setNameError(null)
                    },
                    onKeyDown: handleNameInputKeyDown,
                  }),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-pers-btn dsh-pers-btn-primary',
                      disabled,
                      onClick: handleConfirmName,
                    },
                    t('presetConfirm'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-pers-btn dsh-pers-btn-ghost',
                      onClick: handleCancelInline,
                    },
                    t('presetCancel'),
                  ),
                  nameError
                    ? h('p', { id: nameErrorId, className: 'dsh-pers-status dsh-pers-status-error', role: 'alert' }, nameError)
                    : null,
                )
                : null,

              // Inline delete confirmation bar
              inlineMode === 'delete'
                ? h(
                  'div',
                  { className: 'dsh-pers-inline-bar', role: 'alertdialog', 'aria-label': t('presetDeleteConfirm') },
                  h(
                    'span',
                    { className: 'dsh-pers-status' },
                    `${t('presetDeleteConfirm')} (${activePreset.name})`,
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-pers-btn dsh-pers-btn-danger',
                      disabled,
                      autoFocus: true,
                      onClick: handleConfirmDelete,
                    },
                    t('presetDeleteAction'),
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-pers-btn dsh-pers-btn-ghost',
                      onClick: handleCancelInline,
                    },
                    t('presetCancel'),
                  ),
                )
                : null,
            ),

            // Instructions textarea
            h(
              'div',
              { className: 'dsh-pers-block' },
              h(
                'div',
                { className: 'dsh-pers-editor-head' },
                h('label', { className: 'dsh-pers-label', htmlFor: instructionsId }, t('instructionsLabel')),
                h('span', { className: 'dsh-pers-count' }, countText),
              ),
              h('p', { className: 'dsh-pers-hint' }, t('instructionsHint')),
              h('textarea', {
                id: instructionsId,
                className: 'dsh-pers-textarea',
                value: activePreset.instructions,
                placeholder: t('instructionsPlaceholder'),
                disabled,
                spellCheck: false,
                onChange: handleInstructionsChange,
              }),

              // Footer actions
              h(
                'div',
                { className: 'dsh-pers-footer' },
                h(
                  'p',
                  {
                    className: statusIsError
                      ? 'dsh-pers-status dsh-pers-status-error'
                      : 'dsh-pers-status',
                    role: 'status',
                  },
                  statusText,
                ),
                h(
                  'div',
                  { className: 'dsh-pers-btn-group' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-pers-btn dsh-pers-btn-ghost',
                      disabled: disabled || activePreset.instructions.length === 0,
                      onClick: handleClearCurrent,
                    },
                    t('clearCurrent'),
                  ),
                  dirty
                    ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'dsh-pers-btn dsh-pers-btn-outline',
                        disabled: saving,
                        onClick: handleDiscard,
                      },
                      t('discard'),
                    )
                    : null,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'dsh-pers-btn dsh-pers-btn-primary',
                      disabled: disabled || !dirty,
                      onClick: () => { void handleSave() },
                    },
                    saving ? t('saving') : t('save'),
                  ),
                ),
              ),
            ),
          ),
        ),
      )
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(LOCALE_NS, { zh, en }),
          'personalization-dafeiyu: dictionaries',
        )
        const t = ctx.locale.bind(LOCALE_NS)
        const form = ctx.configForms.get(ENTRY_ID)

        ctx.effect(
          () => ctx.configForms.whileServed([ENTRY_ID], () => {
            const disposeSection = ctx.slots.inject('settings.section', () => ctx.slots.register({
              name: 'settings.section',
              id: SECTION_ID,
              order: 5,
              label: () => t('nav'),
              locale: LOCALE_NS,
              inject: () => ({
                hooks: { form },
                saveConfig: (next, expectedRevision) => form.mutate([
                  { op: 'set', path: ['enabled'], value: next.enabled },
                  { op: 'set', path: ['scope'], value: next.scope },
                  { op: 'set', path: ['activePresetId'], value: next.activePresetId },
                  { op: 'set', path: ['presets'], value: next.presets },
                ], expectedRevision),
              }),
            }, PersonalizationSection))

            const disposeIcon = ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
              name: 'settings.section.icon',
              id: SECTION_ID,
            }, PersonalizationNavIcon))

            return () => {
              disposeIcon()
              disposeSection()
            }
          }),
          'personalization-dafeiyu: settings section',
        )
      },
    }
  },
})
