<script setup lang="ts">
/** Chooses which scenes of a light are in Apple Home. The rules are in scene-picker-state.js, and this only shows them. */
import type { Device, PluginConfig } from '@bwp91/plugin-ui-kit'

import {
  addEntry,
  changeConfig,
  errorText,
  findEntry,
  getHost,
  NO_CHANGE,
  readConfig,
  removeEntry,
  request,
  SelectBox,
  showError,
  withSpinner,
} from '@bwp91/plugin-ui-kit'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'

import { deviceConfig } from './devices.js'
import * as rules from './scene-picker-state.js'

const props = defineProps<{ active: boolean }>()

interface Light {
  deviceId: string
  model: string
  name: string
}
interface Scene {
  category: string
  name: string
  source: string
  /** `lan` when the plugin sends this scene over the home network first. */
  transport?: string
}
interface Picked {
  lightScene: Set<string>
  tapToRun: Set<string>
}
type Flags = ReturnType<typeof rules.emptyFlags>
type Change = (names: string[], picked: Picked, initial: Flags) => { nextNames: string[], nextPicked: Picked }

const lights = ref<Light[]>([])
const lightId = ref<string>()
const status = ref('')
const isLoading = ref(false)
/** Are the settings of the chosen light read? Before that, nothing can be ticked. */
const isReady = ref(false)
const catalog = shallowRef<Scene[]>([])
const categories = ref<string[]>([])
const fixedCounts = shallowRef(rules.emptyFixedCounts())
const savedNames = shallowRef<string[]>([])
const flags = shallowRef<Flags>(rules.emptyFlags())
const picked = shallowRef<Picked>(rules.emptyPickedSources())
const search = ref('')
const category = ref('')
const isSelectedOnly = ref(false)

/** The switches as they were when the page was opened, by light. "Clear" goes back to them (#1420). */
const firstFlags = new Map<string, Flags>()
/** Grows with each light that is opened, so a late answer for another light is not shown. */
let turn = 0

const light = computed(() => lights.value.find(x => x.deviceId === lightId.value))
const savedSet = computed(() => new Set(savedNames.value.map(name => name.toLowerCase())))
const scenes = computed<Scene[]>(() => {
  const known = new Set(catalog.value.map(scene => scene.name.toLowerCase()))
  return [
    ...catalog.value,
    ...savedNames.value
      .filter(name => !known.has(name.toLowerCase()))
      .map(name => ({ name, category: 'Not in catalog', source: 'unmatched' })),
  ]
})
const visible = computed(() => {
  const text = search.value.trim().toLowerCase()
  return scenes.value.filter(scene => (!category.value || scene.category === category.value)
    && (!isSelectedOnly.value || isChecked(scene))
    && (!text || `${scene.name}\n${scene.category}\n${scene.transport === 'lan'
      ? 'lan'
      : ''}`.toLowerCase().includes(text)))
})
const areAllVisibleChecked = computed(() => visible.value.length > 0 && visible.value.every(isChecked))
/** Names that are a light scene and a Tap-to-Run scene. The plugin only looks at the name, so they go together. */
const sharedNames = computed<Set<string>>(() => flags.value.sceneSelector && flags.value.sceneSelectorTapToRun
  ? rules.findSharedSceneNames(catalog.value) as Set<string>
  : new Set())
const summary = computed(() => isReady.value
  ? rules.summarizeSceneSelection({
    activeFlags: flags.value,
    catalog: catalog.value,
    fixedCounts: fixedCounts.value,
    savedNames: savedNames.value,
    visibleCount: visible.value.length,
  }).text
  : '')
const emptyText = computed(() => {
  if (isLoading.value) {
    return 'Loading scenes...'
  }
  if (!isReady.value) {
    return lights.value.length
      ? 'Could not load plugin config.'
      : 'No scene-capable lights found.'
  }
  return scenes.value.length
    ? 'No scenes match your current filter.'
    : 'No scenes found yet. Save your Govee credentials and restart Homebridge once.'
})

function isChecked(scene: Scene): boolean {
  return rules.isSceneRowChecked(scene, savedSet.value, picked.value)
}

function asDevice(x: Light): Device {
  return {
    context: { gvDeviceId: x.deviceId, gvModel: x.model },
    displayName: x.name,
  }
}

function namesIn(entry: Record<string, any> | undefined): string[] {
  const names: string[] = (Array.isArray(entry?.sceneSelectorScenes)
    ? entry.sceneSelectorScenes
    : [])
    .map((name: unknown) => String(name || '').trim())
    .filter(Boolean)
  return names.filter((name, index) => names.findIndex(x => x.toLowerCase() === name.toLowerCase()) === index)
}

/** Shows what the settings say about this light. */
function showEntry(config: PluginConfig | undefined, chosen: Light): void {
  const entry = findEntry(config, deviceConfig, asDevice(chosen))?.entry
  savedNames.value = namesIn(entry)
  flags.value = rules.flagsFromEntry(entry)
  rules.captureBaselineFlags(firstFlags, chosen.deviceId, entry)
  picked.value = rules.seedPickedSources({ activeFlags: flags.value, catalog: catalog.value, savedNames: savedNames.value })
}

function describe(result: any, chosen: Light): string {
  const n = catalog.value.length
  const plural = n === 1
    ? ''
    : 's'
  let text = `${n} scene${plural} loaded`
  if (result?.usesOpenApi) {
    const cloudOnly = result.openApiLightCount - (result.lanLightCount || 0)
    if (!result.openApiLightCount) {
      text = 'OpenAPI light scenes unavailable (check Homebridge log and restart)'
    } else if (!result.lanLightCount) {
      text = `${n} OpenAPI scene${plural}`
    } else {
      text = `${n} scene${plural} (${cloudOnly > 0
        ? `${result.lanLightCount} LAN-first, ${cloudOnly} OpenAPI-only`
        : 'LAN-first'})`
    }
    if (result.fromCache) {
      text += ` · Tap-to-Run scenes from cache${result.liveFetchFailed ? ' (live fetch failed)' : ''}`
    } else if (result.liveFetchFailed) {
      text += ' · Tap-to-Run live fetch failed'
    }
  } else if (result?.fromCache) {
    text = `Showing ${n} cached scene${plural} (${result.liveFetchFailed ? 'live fetch failed' : 'save Govee credentials and restart Homebridge to refresh'})`
  } else if (result?.liveFetchFailed) {
    text = 'Live fetch failed (no cached scenes available)'
  }
  return `Model: ${result?.model || chosen.model} · ${text}`
}

async function openLight(refresh = false): Promise<void> {
  turn += 1
  const mine = turn
  const chosen = light.value
  search.value = ''
  category.value = ''
  isSelectedOnly.value = false
  isReady.value = false
  catalog.value = []
  categories.value = []
  savedNames.value = []
  fixedCounts.value = rules.emptyFixedCounts()
  if (!chosen) {
    status.value = 'No scene-capable lights found yet. Restart Homebridge once after updating to populate the Scene Picker.'
    return
  }
  isLoading.value = true
  status.value = ''
  const [config, answer] = await withSpinner(() => Promise.allSettled([
    // A change that changes nothing: it waits for the changes before it, so this never reads old settings
    changeConfig(() => NO_CHANGE),
    request('/getScenesForDevice', {
      deviceId: chosen.deviceId,
      ...(refresh
        ? { refresh }
        : {}),
    }),
  ]))
  if (mine !== turn) {
    return
  }
  isLoading.value = false
  if (config.status === 'rejected') {
    status.value = `Model: ${chosen.model} · Could not load plugin config`
    getHost().toast.error(errorText(config.reason), 'Error')
    return
  }
  if (answer.status === 'fulfilled') {
    catalog.value = Array.isArray(answer.value?.scenes)
      ? answer.value.scenes
      : []
    categories.value = Array.isArray(answer.value?.categories)
      ? answer.value.categories
      : []
    fixedCounts.value = answer.value?.fixedCounts ?? rules.emptyFixedCounts()
    status.value = describe(answer.value, chosen)
  } else {
    status.value = `Model: ${chosen.model} · Could not load scenes (showing saved selections only)`
    getHost().toast.error(errorText(answer.reason), 'Error')
  }
  showEntry(config.value, chosen)
  isReady.value = true
}

/** Changes the choice of scenes in the settings, and then shows what the settings say. */
async function apply(change: Change): Promise<boolean> {
  const chosen = light.value
  if (!chosen || !isReady.value) {
    return false
  }
  const mine = turn
  const scenesNow = catalog.value
  const initial = firstFlags.get(chosen.deviceId) ?? rules.emptyFlags()
  const device = asDevice(chosen)
  let error: unknown
  try {
    await changeConfig(async (config) => {
      let found = findEntry(config, deviceConfig, device)
      const names = namesIn(found?.entry)
      const before = scenesNow.length
        ? rules.seedPickedSources({
            activeFlags: rules.flagsFromEntry(found?.entry),
            catalog: scenesNow,
            savedNames: names,
          })
        : picked.value
      const { nextNames, nextPicked } = change(names, before, initial)
      if (!found && nextNames.length) {
        found = await addEntry(config, deviceConfig, device)
      }
      if (!found) {
        return NO_CHANGE
      }
      const result = rules.applySceneSelectionToEntry({
        entry: found.entry,
        hasCatalog: scenesNow.length > 0,
        initialFlags: initial,
        nextNames,
        pickedSources: nextPicked,
      })
      if (result.removeEntry) {
        removeEntry(config, found)
      }
    })
  } catch (reason) {
    error = reason
    getHost().toast.error(errorText(reason), 'Error')
  }
  try {
    const config = await readConfig()
    if (mine === turn) {
      showEntry(config, chosen)
    }
  } catch (reason) {
    showError(reason)
  }
  return !error
}

async function toggle(scene: Scene, box: HTMLInputElement): Promise<void> {
  const { checked } = box
  await apply((names, sources, initialFlags) => rules.toggleSceneSelection({
    checked,
    initialFlags,
    name: scene.name,
    pickedSources: sources,
    savedNames: names,
    source: scene.source,
  }))
  // When the change failed, the browser has already changed the tick
  await nextTick()
  box.checked = isChecked(scene)
}

async function toggleVisible(): Promise<void> {
  const visibleScenes = visible.value
  if (await apply((names, sources, initialFlags) => rules.toggleVisibleScenes({
    initialFlags,
    pickedSources: sources,
    savedNames: names,
    visibleScenes,
  }))) {
    getHost().toast.success('Selection updated - press Save to apply.', 'Scene Picker')
  }
}

async function clear(): Promise<void> {
  if (await apply(() => ({
    nextNames: [],
    nextPicked: rules.emptyPickedSources(),
  }))) {
    const initial = firstFlags.get(lightId.value!)
    getHost().toast.info(initial?.sceneSelector || initial?.sceneSelectorTapToRun
      ? 'Selection cleared (all scenes will be shown) - press Save to apply.'
      : 'Selection cleared and Scene Selector reverted - press Save to apply.', 'Scene Picker')
  }
}

/** The settings can have changed in another tab, so this reads all again each time the tab opens. */
async function open(): Promise<void> {
  try {
    const answer = await withSpinner(() => request('/getSceneLights'))
    lights.value = Array.isArray(answer)
      ? answer
      : []
    if (!light.value) {
      lightId.value = lights.value[0]?.deviceId
    }
    await openLight()
  } catch (error) {
    lights.value = []
    await openLight()
    status.value = 'Could not load scene-capable lights.'
    getHost().toast.error(errorText(error), 'Error')
  }
}

function badge(scene: Scene): string {
  return ({ tapToRun: 'bg-primary badge-primary', unmatched: 'text-bg-warning badge-warning' } as Record<string, string>)[scene.source]
    ?? 'text-bg-secondary badge-secondary'
}

watch(() => props.active, active => active && open(), { immediate: true })
</script>

<template>
  <div>
    <div class="mb-3">
      <label class="mb-1"><strong>Light</strong></label>
      <SelectBox
        v-model="lightId"
        label="Light"
        :options="lights.map(x => ({ text: x.name, value: x.deviceId }))"
        empty="No Scene-Capable Lights Found"
        @change="openLight()"
      />
      <div class="uk-muted small mt-1" role="status">
        {{ status }}
      </div>
    </div>
    <div class="d-flex flex-wrap align-items-center tools mb-2">
      <input v-model="search" type="search" class="form-control search" placeholder="Search scenes..." aria-label="Search scenes">
      <div class="category">
        <SelectBox
          v-model="category"
          label="Filter by category"
          :options="[{ text: 'All categories', value: '' }, ...categories.map(name => ({ text: name, value: name }))]"
        />
      </div>
      <label class="hb-uix-switch switch small text-nowrap">
        <input v-model="isSelectedOnly" type="checkbox">
        <span class="hb-uix-slider hb-uix-round" />
        Selected only
      </label>
    </div>
    <div class="d-flex flex-wrap justify-content-between align-items-center tools mb-2">
      <div class="small uk-muted" aria-live="polite">
        {{ summary }}
      </div>
      <div class="d-flex tools buttons">
        <button type="button" class="btn btn-sm btn-primary m-0" :disabled="!isReady || !visible.length" @click="toggleVisible">
          {{ areAllVisibleChecked ? 'Unselect Visible' : 'Select Visible' }}
        </button>
        <button type="button" class="btn btn-sm btn-primary m-0" :disabled="!isReady || !savedNames.length" @click="clear">
          Clear
        </button>
        <button type="button" class="btn btn-sm btn-primary m-0" title="Reload scenes" aria-label="Reload scenes" @click="openLight(true)">
          <i aria-hidden="true" class="fas fa-sync-alt" />
        </button>
      </div>
    </div>
    <div class="list-group scenes">
      <div v-if="!visible.length" class="list-group-item text-center uk-muted small">
        {{ emptyText }}
      </div>
      <label
        v-for="scene in visible"
        :key="`${scene.source} ${scene.name}`"
        class="list-group-item list-group-item-action d-flex justify-content-between align-items-center py-2 px-3 mb-0 tools scene"
      >
        <span class="hb-uix-switch switch text-break">
          <input type="checkbox" :disabled="!isReady" :checked="isChecked(scene)" @change="toggle(scene, $event.target as HTMLInputElement)">
          <span class="hb-uix-slider hb-uix-round" />
          {{ scene.name }}
        </span>
        <span class="d-flex flex-wrap justify-content-end align-items-center tools badges">
          <span
            v-if="sharedNames.has(scene.name.trim().toLowerCase())"
            class="badge rounded-pill text-bg-light badge-light"
            title="Allowlist matches by name — applies to both Built-in and Tap-to-Run while both sources are enabled."
          >Shared name</span>
          <span
            v-if="scene.transport === 'lan'"
            class="badge rounded-pill text-bg-success badge-success"
            title="Sent over your home network first, and through the cloud if that does not work."
          >LAN</span>
          <span class="badge rounded-pill" :class="badge(scene)">{{ scene.category }}</span>
        </span>
      </label>
    </div>
    <div class="uk-muted small mt-2">
      Tick the scenes you want in Apple Home, then press <strong>Save</strong>. Ticking a scene turns on
      <strong>Scene Selector</strong> for this light. Leave everything unticked to show every scene.
    </div>
  </div>
</template>

<style scoped>
.tools {
  gap: 0.5rem;
}
.search {
  flex: 1 1 14rem;
  width: auto;
}
.category {
  flex: 1 0 11rem;
}
.scenes {
  max-height: 440px;
  overflow-y: auto;
}
.scene {
  cursor: pointer;
}
.badges {
  flex-shrink: 0;
}
.switch {
  line-height: 25px;
  margin-bottom: 0;
  min-height: 25px;
}
@media (min-width: 768px) {
  .category {
    flex-grow: 0;
  }
}
@media (max-width: 575.98px) {
  .buttons {
    width: 100%;
  }
  .buttons .btn {
    flex: 1 1 auto;
  }
}
/* The colour of Bootstrap for a line under the mouse is almost white */
:global(.dark-mode .scenes .list-group-item-action:hover) {
  background-color: #3d3d3d;
  color: #eee;
}
</style>
