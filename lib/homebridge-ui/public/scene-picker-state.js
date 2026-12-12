export const MAX_HOMEKIT_INPUTS = 97

function normName(name) {
  return String(name || '').trim().toLowerCase()
}

export function emptyFixedCounts() {
  return {
    nightlight: 0,
    snapshot: 0,
    diy: 0,
    videoMode: 0,
  }
}

export function emptyFlags() {
  return {
    hadEntry: false,
    sceneSelector: false,
    sceneSelectorTapToRun: false,
    sceneSelectorSnapshots: false,
    sceneSelectorDiy: false,
    sceneSelectorVideoModes: false,
  }
}

export function flagsFromEntry(entry) {
  return {
    hadEntry: Boolean(entry),
    sceneSelector: Boolean(entry?.sceneSelector),
    sceneSelectorTapToRun: Boolean(entry?.sceneSelectorTapToRun),
    sceneSelectorSnapshots: Boolean(entry?.sceneSelectorSnapshots),
    sceneSelectorDiy: Boolean(entry?.sceneSelectorDiy),
    sceneSelectorVideoModes: Boolean(entry?.sceneSelectorVideoModes),
  }
}

// Record the initial saved config flags once per device for the lifetime of the
// settings session so Clear still reverts auto-enabled flags after Refresh or
// switching lights (#1420).
export function captureBaselineFlags(baselineMap, deviceId, entry) {
  if (!baselineMap.has(deviceId)) {
    baselineMap.set(deviceId, flagsFromEntry(entry))
  }
  return baselineMap.get(deviceId)
}

export function emptyPickedSources() {
  return {
    lightScene: new Set(),
    tapToRun: new Set(),
  }
}

export function seedPickedSources({ savedNames, catalog, activeFlags }) {
  const picked = emptyPickedSources()
  const sel = new Set(savedNames.map(normName).filter(Boolean))
  // With both switches off nothing is selected, so no row should look ticked
  if (!activeFlags?.sceneSelector && !activeFlags?.sceneSelectorTapToRun) {
    return picked
  }
  catalog.forEach((scene) => {
    const low = normName(scene.name)
    if (!low || !sel.has(low)) {
      return
    }
    if (scene.source === 'tapToRun') {
      if (activeFlags.sceneSelectorTapToRun) {
        picked.tapToRun.add(low)
      }
    } else if (activeFlags.sceneSelector) {
      picked.lightScene.add(low)
    }
  })
  return picked
}

export function isSceneRowChecked(scene, savedSet, pickedSources) {
  const low = normName(scene.name)
  if (scene.source === 'tapToRun') {
    return pickedSources.tapToRun.has(low)
  }
  if (scene.source === 'unmatched') {
    return savedSet.has(low)
  }
  return pickedSources.lightScene.has(low)
}

export function findSharedSceneNames(catalog) {
  const lightNames = new Set()
  const ttrNames = new Set()
  catalog.forEach((scene) => {
    const low = normName(scene.name)
    if (!low) {
      return
    }
    if (scene.source === 'tapToRun') {
      ttrNames.add(low)
    } else if (scene.source !== 'unmatched') {
      lightNames.add(low)
    }
  })
  const shared = new Set()
  ttrNames.forEach((low) => {
    if (lightNames.has(low)) {
      shared.add(low)
    }
  })
  return shared
}

export function toggleSceneSelection({
  savedNames,
  pickedSources,
  name,
  source,
  checked,
  initialFlags,
}) {
  const trimmed = String(name || '').trim()
  const low = trimmed.toLowerCase()
  const nextPicked = {
    lightScene: new Set(pickedSources.lightScene),
    tapToRun: new Set(pickedSources.tapToRun),
  }
  if (source === 'tapToRun') {
    if (checked) {
      nextPicked.tapToRun.add(low)
    } else {
      nextPicked.tapToRun.delete(low)
    }
  } else if (source !== 'unmatched') {
    if (checked) {
      nextPicked.lightScene.add(low)
    } else {
      nextPicked.lightScene.delete(low)
    }
  }

  // When unchecking a scene whose name is also selected in the other source,
  // check whether the clicked source will stay enabled in config (either from
  // the session baseline or because other scenes remain checked in it). Since
  // sceneSelectorScenes is a flat name list, keeping the name would keep this
  // row exposed in HomeKit and re-checked on reload - so uncheck both rows.
  if (!checked && (source === 'tapToRun' || source === 'lightScene')) {
    const clickedSet = source === 'tapToRun'
      ? nextPicked.tapToRun
      : nextPicked.lightScene
    const otherSet = source === 'tapToRun'
      ? nextPicked.lightScene
      : nextPicked.tapToRun
    const clickedFlagOn = source === 'tapToRun'
      ? Boolean(initialFlags?.sceneSelectorTapToRun)
      : Boolean(initialFlags?.sceneSelector)
    if (otherSet.has(low) && (clickedFlagOn || clickedSet.size > 0)) {
      otherSet.delete(low)
    }
  }

  let nextNames
  if (checked) {
    nextNames = savedNames.some(n => normName(n) === low)
      ? savedNames.slice()
      : savedNames.concat(trimmed)
  } else if (nextPicked.lightScene.has(low) || nextPicked.tapToRun.has(low)) {
    nextNames = savedNames.slice()
  } else {
    nextNames = savedNames.filter(n => normName(n) !== low)
  }
  return { nextNames, nextPicked }
}

export function toggleVisibleScenes({ savedNames, pickedSources, visibleScenes, initialFlags }) {
  const savedSet = new Set(savedNames.map(normName).filter(Boolean))
  const removeAll = visibleScenes.every(s => isSceneRowChecked(s, savedSet, pickedSources))
  let state = {
    nextNames: savedNames.slice(),
    nextPicked: {
      lightScene: new Set(pickedSources.lightScene),
      tapToRun: new Set(pickedSources.tapToRun),
    },
  }
  visibleScenes.forEach((scene) => {
    state = toggleSceneSelection({
      savedNames: state.nextNames,
      pickedSources: state.nextPicked,
      name: scene.name,
      source: scene.source,
      checked: !removeAll,
      initialFlags,
    })
  })
  return state
}

export function applySceneSelectionToEntry({
  entry,
  nextNames,
  pickedSources,
  initialFlags,
  hasCatalog = true,
}) {
  if (nextNames.length > 0) {
    entry.sceneSelectorScenes = nextNames
    if (pickedSources.lightScene.size > 0) {
      entry.sceneSelector = true
    } else if (hasCatalog && !initialFlags.sceneSelector) {
      delete entry.sceneSelector
    }
    if (pickedSources.tapToRun.size > 0) {
      entry.sceneSelectorTapToRun = true
    } else if (hasCatalog && !initialFlags.sceneSelectorTapToRun) {
      delete entry.sceneSelectorTapToRun
    }
    return { removeEntry: false }
  }

  delete entry.sceneSelectorScenes
  if (!initialFlags.sceneSelector) {
    delete entry.sceneSelector
  }
  if (!initialFlags.sceneSelectorTapToRun) {
    delete entry.sceneSelectorTapToRun
  }
  const removeEntry = !initialFlags.hadEntry && Object.keys(entry).every(k => k === 'deviceId' || k === 'label')
  return { removeEntry }
}

export function summarizeSceneSelection({
  catalog,
  savedNames,
  visibleCount,
  activeFlags,
  fixedCounts,
  maxInputs = MAX_HOMEKIT_INPUTS,
}) {
  const flags = activeFlags || emptyFlags()
  const fixed = fixedCounts || emptyFixedCounts()
  const sel = new Set(savedNames.map(normName).filter(Boolean))
  const inCatalog = new Set(catalog.map(s => normName(s.name)).filter(Boolean))
  const unmatchedCount = savedNames.filter(n => !inCatalog.has(normName(n))).length

  const fixedTotal = (flags.sceneSelector
    ? (fixed.nightlight || 0)
    : 0)
  + (flags.sceneSelectorSnapshots
    ? (fixed.snapshot || 0)
    : 0)
  + (flags.sceneSelectorDiy
    ? (fixed.diy || 0)
    : 0)
  + (flags.sceneSelectorVideoModes
    ? (fixed.videoMode || 0)
    : 0)

  const anyFilterableOn = Boolean(flags.sceneSelector || flags.sceneSelectorTapToRun)
  const enabledCatalog = anyFilterableOn
    ? catalog.filter(s => (s.source === 'tapToRun' && flags.sceneSelectorTapToRun) || (s.source !== 'tapToRun' && flags.sceneSelector))
    : []

  // Only count scenes that actually exist in the enabled catalog. If saved names
  // match nothing in the enabled catalog, the plugin ignores the allowlist and
  // exposes every enabled scene (capped at 97).
  const matchedInCatalog = enabledCatalog.filter(s => sel.has(normName(s.name))).length
  const filterableProjected = matchedInCatalog > 0
    ? matchedInCatalog
    : enabledCatalog.length
  const projectedTotal = filterableProjected + fixedTotal
  const exceedsCap = projectedTotal > maxInputs

  const fixedNote = fixedTotal > 0
    ? ` + ${fixedTotal} unfiltered`
    : ''
  const unmatchedNote = unmatchedCount > 0
    ? ` (${unmatchedCount} not in catalog)`
    : ''
  const cap = exceedsCap
    ? ` · ${projectedTotal} total inputs (HomeKit caps selectors at ${maxInputs})`
    : ''

  let text
  if (!anyFilterableOn) {
    text = savedNames.length > 0
      ? `Selected: 0 of ${catalog.length} scenes (no scene source enabled)${fixedNote} (showing ${visibleCount})${cap}`
      : `${catalog.length} scenes available${fixedNote} (showing ${visibleCount})${cap}`
  } else if (matchedInCatalog > 0) {
    text = `Selected: ${matchedInCatalog} of ${catalog.length} scenes${unmatchedNote}${fixedNote} (showing ${visibleCount})${cap}`
  } else if (unmatchedCount > 0) {
    text = `Selected: 0 of ${catalog.length} scenes (${unmatchedCount} not in catalog — all scenes shown)${fixedNote} (showing ${visibleCount})${cap}`
  } else if (savedNames.length > 0) {
    text = `Selected: 0 of ${catalog.length} scenes (none match enabled sources — all scenes shown)${fixedNote} (showing ${visibleCount})${cap}`
  } else {
    text = `No allowlist — all ${enabledCatalog.length} scenes enabled${fixedNote} (showing ${visibleCount})${cap}`
  }

  return {
    matchedInCatalog,
    unmatchedCount,
    fixedTotal,
    projectedTotal,
    exceedsCap,
    text,
  }
}
