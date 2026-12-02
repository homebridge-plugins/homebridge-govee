export const MAX_HOMEKIT_INPUTS = 97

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
  const sel = new Set(savedNames.map(n => n.toLowerCase()))
  const anyOn = Boolean(activeFlags?.sceneSelector || activeFlags?.sceneSelectorTapToRun)
  catalog.forEach((scene) => {
    const low = scene.name.toLowerCase()
    if (!sel.has(low)) {
      return
    }
    if (scene.source === 'tapToRun') {
      if (!anyOn || activeFlags.sceneSelectorTapToRun) {
        picked.tapToRun.add(low)
      }
    } else if (!anyOn || activeFlags.sceneSelector) {
      picked.lightScene.add(low)
    }
  })
  return picked
}

export function isSceneRowChecked(scene, savedSet, pickedSources) {
  const low = scene.name.toLowerCase()
  if (scene.source === 'tapToRun') {
    return pickedSources.tapToRun.has(low)
  }
  if (scene.source === 'unmatched') {
    return savedSet.has(low)
  }
  return pickedSources.lightScene.has(low)
}

export function toggleSceneSelection({ savedNames, pickedSources, name, source, checked }) {
  const low = name.toLowerCase()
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

  let nextNames
  if (checked) {
    nextNames = savedNames.some(n => n.toLowerCase() === low)
      ? savedNames.slice()
      : savedNames.concat(name)
  } else if (nextPicked.lightScene.has(low) || nextPicked.tapToRun.has(low)) {
    nextNames = savedNames.slice()
  } else {
    nextNames = savedNames.filter(n => n.toLowerCase() !== low)
  }
  return { nextNames, nextPicked }
}

export function toggleVisibleScenes({ savedNames, pickedSources, visibleScenes }) {
  const savedSet = new Set(savedNames.map(n => n.toLowerCase()))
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
    })
  })
  return state
}

export function applySceneSelectionToEntry({ entry, nextNames, pickedSources, initialFlags }) {
  if (nextNames.length > 0) {
    entry.sceneSelectorScenes = nextNames
    if (pickedSources.lightScene.size > 0) {
      entry.sceneSelector = true
    } else if (!initialFlags.sceneSelector) {
      delete entry.sceneSelector
    }
    if (pickedSources.tapToRun.size > 0) {
      entry.sceneSelectorTapToRun = true
    } else if (!initialFlags.sceneSelectorTapToRun) {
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
  const sel = new Set(savedNames.map(n => n.toLowerCase()))
  const inCatalog = new Set(catalog.map(s => s.name.toLowerCase()))
  const unmatchedCount = savedNames.filter(n => !inCatalog.has(n.toLowerCase())).length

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
    : catalog

  // Only count scenes that actually exist in the active catalog. If saved names
  // match nothing in the catalog, the plugin ignores the allowlist and exposes
  // every enabled scene (capped at 97).
  const matchedInCatalog = enabledCatalog.filter(s => sel.has(s.name.toLowerCase())).length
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
  if (matchedInCatalog > 0) {
    text = `Selected: ${matchedInCatalog} of ${catalog.length} scenes${unmatchedNote}${fixedNote} (showing ${visibleCount})${cap}`
  } else if (unmatchedCount > 0) {
    text = `Selected: 0 of ${catalog.length} scenes (${unmatchedCount} not in catalog — all scenes shown)${fixedNote} (showing ${visibleCount})${cap}`
  } else if (savedNames.length > 0) {
    text = `Selected: 0 of ${catalog.length} scenes (none match enabled sources — all scenes shown)${fixedNote} (showing ${visibleCount})${cap}`
  } else if (anyFilterableOn) {
    text = `No allowlist — all ${catalog.length} scenes enabled${fixedNote} (showing ${visibleCount})${cap}`
  } else {
    text = `${catalog.length} scenes available${fixedNote} (showing ${visibleCount})${cap}`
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
