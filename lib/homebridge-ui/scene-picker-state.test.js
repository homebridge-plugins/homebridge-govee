import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { Linter } from 'eslint'
import globals from 'globals'
import { describe, expect, it } from 'vitest'

import {
  applySceneSelectionToEntry,
  captureBaselineFlags,
  emptyFixedCounts,
  emptyPickedSources,
  findSharedSceneNames,
  flagsFromEntry,
  isSceneRowChecked,
  seedPickedSources,
  summarizeSceneSelection,
  toggleSceneSelection,
  toggleVisibleScenes,
} from './public/scene-picker-state.js'

const DEV_A = 'AA:BB:CC:DD:EE:FF:00:01'

describe('scene-picker UI state helper (#1420)', () => {
  it('keeps the initial session baseline across Refresh or light switches so Clear still reverts auto-enabled flags', () => {
    const baselineMap = new Map()

    // First load: device is not in config yet
    const initial = captureBaselineFlags(baselineMap, DEV_A, null)
    expect(initial).toMatchObject({
      hadEntry: false,
      sceneSelector: false,
      sceneSelectorTapToRun: false,
    })

    // User ticks a built-in scene -> creates config entry and auto-enables sceneSelector
    const entry = { deviceId: DEV_A, label: 'Desk' }
    const step1 = toggleSceneSelection({
      savedNames: [],
      pickedSources: emptyPickedSources(),
      name: 'Forest',
      source: 'lightScene',
      checked: true,
    })
    const apply1 = applySceneSelectionToEntry({
      entry,
      nextNames: step1.nextNames,
      pickedSources: step1.nextPicked,
      initialFlags: initial,
    })
    expect(apply1).toEqual({ removeEntry: false })
    expect(entry).toEqual({
      deviceId: DEV_A,
      label: 'Desk',
      sceneSelectorScenes: ['Forest'],
      sceneSelector: true,
    })

    // Refresh or switch away & back: captureBaselineFlags sees the now-mutated
    // entry, but must preserve the original baseline from the start of the session
    const afterRefresh = captureBaselineFlags(baselineMap, DEV_A, entry)
    expect(afterRefresh).toEqual(initial)

    // User clicks Clear: auto-enabled flag and auto-created entry are reverted
    const applyClear = applySceneSelectionToEntry({
      entry,
      nextNames: [],
      pickedSources: emptyPickedSources(),
      initialFlags: afterRefresh,
    })
    expect(applyClear).toEqual({ removeEntry: true })
    expect(entry).toEqual({
      deviceId: DEV_A,
      label: 'Desk',
    })
  })

  it('preserves pre-existing sceneSelector flags and entries when Clear is clicked', () => {
    const baselineMap = new Map()
    const entry = {
      deviceId: DEV_A,
      label: 'Desk',
      sceneSelector: true,
      sceneSelectorScenes: ['Forest'],
    }
    const initial = captureBaselineFlags(baselineMap, DEV_A, entry)
    const applyClear = applySceneSelectionToEntry({
      entry,
      nextNames: [],
      pickedSources: emptyPickedSources(),
      initialFlags: initial,
    })
    expect(applyClear).toEqual({ removeEntry: false })
    expect(entry).toEqual({
      deviceId: DEV_A,
      label: 'Desk',
      sceneSelector: true,
    })
  })

  it('enables only the clicked source when a Tap-to-Run shares a name with a built-in scene', () => {
    const catalog = [
      { name: 'Sunrise', category: 'Tap-to-Run', source: 'tapToRun' },
      { name: 'Sunrise', category: 'Natural', source: 'lightScene' },
      { name: 'Forest', category: 'Natural', source: 'lightScene' },
    ]
    const initial = flagsFromEntry(null)
    const entry = { deviceId: DEV_A, label: 'Desk' }

    // Tick only the Tap-to-Run "Sunrise" row
    const step1 = toggleSceneSelection({
      savedNames: [],
      pickedSources: emptyPickedSources(),
      name: 'Sunrise',
      source: 'tapToRun',
      checked: true,
    })
    applySceneSelectionToEntry({
      entry,
      nextNames: step1.nextNames,
      pickedSources: step1.nextPicked,
      initialFlags: initial,
    })
    expect(entry).toEqual({
      deviceId: DEV_A,
      label: 'Desk',
      sceneSelectorScenes: ['Sunrise'],
      sceneSelectorTapToRun: true,
    })
    expect(entry.sceneSelector).toBeUndefined()

    const savedSet1 = new Set(step1.nextNames.map(n => n.toLowerCase()))
    expect(isSceneRowChecked(catalog[0], savedSet1, step1.nextPicked)).toBe(true)
    expect(isSceneRowChecked(catalog[1], savedSet1, step1.nextPicked)).toBe(false)

    // Re-seeding after Refresh restores only the Tap-to-Run row as checked
    const reseeded = seedPickedSources({
      savedNames: entry.sceneSelectorScenes,
      catalog,
      activeFlags: flagsFromEntry(entry),
    })
    expect(isSceneRowChecked(catalog[0], savedSet1, reseeded)).toBe(true)
    expect(isSceneRowChecked(catalog[1], savedSet1, reseeded)).toBe(false)

    // Tick the built-in "Sunrise" row too, then untick the Tap-to-Run row
    const step2 = toggleSceneSelection({
      savedNames: step1.nextNames,
      pickedSources: reseeded,
      name: 'Sunrise',
      source: 'lightScene',
      checked: true,
    })
    applySceneSelectionToEntry({
      entry,
      nextNames: step2.nextNames,
      pickedSources: step2.nextPicked,
      initialFlags: initial,
    })
    expect(entry.sceneSelector).toBe(true)
    expect(entry.sceneSelectorTapToRun).toBe(true)

    const step3 = toggleSceneSelection({
      savedNames: step2.nextNames,
      pickedSources: step2.nextPicked,
      name: 'Sunrise',
      source: 'tapToRun',
      checked: false,
    })
    applySceneSelectionToEntry({
      entry,
      nextNames: step3.nextNames,
      pickedSources: step3.nextPicked,
      initialFlags: initial,
    })
    expect(step3.nextNames).toEqual(['Sunrise'])
    expect(entry.sceneSelector).toBe(true)
    expect(entry.sceneSelectorTapToRun).toBeUndefined()
  })

  it('ignores stale Not-in-catalog names when computing the 97-input cap warning', () => {
    const catalog = Array.from({ length: 100 }, (_, i) => ({
      name: `Scene ${i + 1}`,
      category: 'Natural',
      source: 'lightScene',
    }))

    // Only stale saved names: plugin falls back to exposing all 100 enabled scenes -> warns over 97
    const staleOnly = summarizeSceneSelection({
      catalog,
      savedNames: ['Removed A', 'Removed B'],
      visibleCount: 102,
      activeFlags: {
        ...flagsFromEntry(null),
        sceneSelector: true,
      },
      fixedCounts: emptyFixedCounts(),
    })
    expect(staleOnly).toMatchObject({
      matchedInCatalog: 0,
      unmatchedCount: 2,
      projectedTotal: 100,
      exceedsCap: true,
    })
    expect(staleOnly.text).toContain('2 not in catalog — all scenes shown')
    expect(staleOnly.text).toContain('100 total inputs (HomeKit caps selectors at 97)')

    // Real catalog matches + 1 stale name: projectedTotal counts only the real matches
    const mixed = summarizeSceneSelection({
      catalog,
      savedNames: ['Scene 1', 'Scene 2', 'Removed A'],
      visibleCount: 101,
      activeFlags: {
        ...flagsFromEntry(null),
        sceneSelector: true,
      },
      fixedCounts: emptyFixedCounts(),
    })
    expect(mixed).toMatchObject({
      matchedInCatalog: 2,
      unmatchedCount: 1,
      projectedTotal: 2,
      exceedsCap: false,
    })
    expect(mixed.text).toContain('Selected: 2 of 100 scenes (1 not in catalog)')

    // Filtered scenes + unfiltered fixed inputs crossing 97 still triggers the cap warning
    const withFixed = summarizeSceneSelection({
      catalog,
      savedNames: catalog.slice(0, 95).map(s => s.name),
      visibleCount: 100,
      activeFlags: {
        ...flagsFromEntry(null),
        sceneSelector: true,
        sceneSelectorSnapshots: true,
        sceneSelectorDiy: true,
      },
      fixedCounts: {
        nightlight: 2,
        snapshot: 1,
        diy: 2,
        videoMode: 6,
      },
    })
    expect(withFixed).toMatchObject({
      matchedInCatalog: 95,
      fixedTotal: 5,
      projectedTotal: 100,
      exceedsCap: true,
    })
    expect(withFixed.text).toContain('+ 5 unfiltered')
    expect(withFixed.text).toContain('100 total inputs (HomeKit caps selectors at 97)')

    // Saved name exists only in Tap-to-Run while only built-in sceneSelector is enabled
    const wrongSourceCatalog = catalog.concat({
      name: 'OnlyTtr',
      category: 'Tap-to-Run',
      source: 'tapToRun',
    })
    const wrongSource = summarizeSceneSelection({
      catalog: wrongSourceCatalog,
      savedNames: ['OnlyTtr'],
      visibleCount: 101,
      activeFlags: {
        ...flagsFromEntry(null),
        sceneSelector: true,
      },
      fixedCounts: emptyFixedCounts(),
    })
    expect(wrongSource).toMatchObject({
      matchedInCatalog: 0,
      unmatchedCount: 0,
      projectedTotal: 100,
      exceedsCap: true,
    })
    expect(wrongSource.text).toContain('none match enabled sources — all scenes shown')
  })

  it('toggles only the visible rows while preserving selections from other categories', () => {
    const visibleTtr = [
      { name: 'DreamView', category: 'Tap-to-Run', source: 'tapToRun' },
    ]
    const initialPicked = {
      lightScene: new Set(['forest']),
      tapToRun: new Set(),
    }

    const selected = toggleVisibleScenes({
      savedNames: ['Forest'],
      pickedSources: initialPicked,
      visibleScenes: visibleTtr,
    })
    expect(selected.nextNames).toEqual(['Forest', 'DreamView'])
    expect([...selected.nextPicked.lightScene]).toEqual(['forest'])
    expect([...selected.nextPicked.tapToRun]).toEqual(['dreamview'])

    const unselected = toggleVisibleScenes({
      savedNames: selected.nextNames,
      pickedSources: selected.nextPicked,
      visibleScenes: visibleTtr,
    })
    expect(unselected.nextNames).toEqual(['Forest'])
    expect([...unselected.nextPicked.lightScene]).toEqual(['forest'])
    expect([...unselected.nextPicked.tapToRun]).toEqual([])
  })

  it('couples shared-name unchecks when both sources remain enabled and finds shared names', () => {
    const catalog = [
      { name: 'Sunrise', category: 'Tap-to-Run', source: 'tapToRun' },
      { name: 'Away', category: 'Tap-to-Run', source: 'tapToRun' },
      { name: 'Sunrise', category: 'Natural', source: 'lightScene' },
      { name: 'Forest', category: 'Natural', source: 'lightScene' },
    ]
    expect([
      ...findSharedSceneNames(catalog),
    ]).toEqual(['sunrise'])

    const activeFlags = {
      ...flagsFromEntry(null),
      sceneSelector: true,
      sceneSelectorTapToRun: true,
    }
    const picked = seedPickedSources({
      savedNames: ['Sunrise', 'Away', 'Forest'],
      catalog,
      activeFlags,
    })
    expect(picked.lightScene.has('sunrise')).toBe(true)
    expect(picked.tapToRun.has('sunrise')).toBe(true)

    // Unchecking Tap-to-Run "Sunrise" while both sources stay enabled removes
    // "Sunrise" from both sources so UI, counter, reload, and HomeKit agree
    const next = toggleSceneSelection({
      savedNames: ['Sunrise', 'Away', 'Forest'],
      pickedSources: picked,
      name: 'Sunrise',
      source: 'tapToRun',
      checked: false,
      initialFlags: activeFlags,
    })
    expect(next.nextNames).toEqual(['Away', 'Forest'])
    expect(next.nextPicked.tapToRun.has('sunrise')).toBe(false)
    expect(next.nextPicked.lightScene.has('sunrise')).toBe(false)

    const reseeded = seedPickedSources({
      savedNames: next.nextNames,
      catalog,
      activeFlags,
    })
    const savedSet = new Set(next.nextNames.map(n => n.toLowerCase()))
    expect(isSceneRowChecked(catalog[0], savedSet, reseeded)).toBe(false)
    expect(isSceneRowChecked(catalog[2], savedSet, reseeded)).toBe(false)
  })

  it('avoids false 97-cap warnings when no filterable source is enabled and counts enabled scenes only', () => {
    const catalog = [
      ...Array.from({ length: 100 }, (_, i) => ({
        name: `BuiltIn ${i + 1}`,
        category: 'Natural',
        source: 'lightScene',
      })),
      { name: 'Bedtime', category: 'Tap-to-Run', source: 'tapToRun' },
      { name: 'Movie', category: 'Tap-to-Run', source: 'tapToRun' },
    ]

    // Neither sceneSelector nor sceneSelectorTapToRun enabled: only fixed snapshots count
    const snapshotsOnly = summarizeSceneSelection({
      catalog,
      savedNames: [],
      visibleCount: 102,
      activeFlags: {
        ...flagsFromEntry(null),
        sceneSelectorSnapshots: true,
      },
      fixedCounts: {
        nightlight: 0,
        snapshot: 2,
        diy: 0,
        videoMode: 0,
      },
    })
    expect(snapshotsOnly).toMatchObject({
      projectedTotal: 2,
      exceedsCap: false,
    })
    expect(snapshotsOnly.text).toBe('102 scenes available + 2 unfiltered (showing 102)')

    // Only Tap-to-Run enabled with no allowlist: reports 2 enabled scenes, not 102
    const ttrOnly = summarizeSceneSelection({
      catalog,
      savedNames: [],
      visibleCount: 102,
      activeFlags: {
        ...flagsFromEntry(null),
        sceneSelectorTapToRun: true,
      },
      fixedCounts: emptyFixedCounts(),
    })
    expect(ttrOnly).toMatchObject({
      projectedTotal: 2,
      exceedsCap: false,
    })
    expect(ttrOnly.text).toBe('No allowlist — all 2 scenes enabled (showing 102)')
  })

  it('preserves auto-enabled source flags when unchecking an unmatched row in degraded-catalog mode', () => {
    const entry = {
      deviceId: DEV_A,
      label: 'Desk',
      sceneSelector: true,
      sceneSelectorScenes: ['Forest', 'Aurora'],
    }
    const res = applySceneSelectionToEntry({
      entry,
      nextNames: ['Aurora'],
      pickedSources: emptyPickedSources(),
      initialFlags: flagsFromEntry(null),
      hasCatalog: false,
    })
    expect(res).toEqual({ removeEntry: false })
    expect(entry.sceneSelector).toBe(true)
    expect(entry.sceneSelectorScenes).toEqual(['Aurora'])
  })

  it('does not self-await saveChain inside the save error recovery handler in index.html', () => {
    const html = readFileSync(
      fileURLToPath(new URL('./public/index.html', import.meta.url)),
      'utf8',
    )
    const catchIdx = html.indexOf('sceneState.saveChain = sceneState.saveChain.then(run, run).catch(')
    expect(catchIdx).toBeGreaterThan(-1)
    const catchBlock = html.slice(catchIdx, catchIdx + 700)
    expect(catchBlock).toContain('readDeviceConfig(deviceId)')
    expect(catchBlock).not.toContain('readDeviceState(')
  })

  it('ticks nothing when both scene switches are off, so ticking a Tap-to-Run leaves sceneSelector off', () => {
    const catalog = [
      { name: 'Aurora', category: 'Natural', source: 'lightScene' },
      { name: 'Movie', category: 'Tap-to-Run', source: 'tapToRun' },
    ]
    const entry = {
      deviceId: DEV_A,
      label: 'Desk',
      sceneSelectorScenes: ['Aurora'],
    }
    const initialFlags = flagsFromEntry(entry)
    const picked = seedPickedSources({
      savedNames: ['Aurora'],
      catalog,
      activeFlags: initialFlags,
    })
    const savedSet = new Set(['aurora'])
    expect(isSceneRowChecked(catalog[0], savedSet, picked)).toBe(false)

    const step = toggleSceneSelection({
      savedNames: ['Aurora'],
      pickedSources: picked,
      name: 'Movie',
      source: 'tapToRun',
      checked: true,
      initialFlags,
    })
    applySceneSelectionToEntry({
      entry,
      nextNames: step.nextNames,
      pickedSources: step.nextPicked,
      initialFlags,
    })
    expect(entry.sceneSelectorTapToRun).toBe(true)
    expect(entry.sceneSelector).toBeUndefined()
  })

  it('uses no undefined names in the settings page script, so ticking a scene does not throw', () => {
    const html = readFileSync(
      fileURLToPath(new URL('./public/index.html', import.meta.url)),
      'utf8',
    )
    const script = html.match(/<script>([\s\S]*?)<\/script>/)[1]
    // The page sets some globals by plain assignment, and the browser exposes element ids
    const known = new Set([
      ...[
        ...script.matchAll(/^\s*(\w+) = /gm),
      ].map(m => m[1]),
      ...[
        ...html.matchAll(/ id="(\w+)"/g),
      ].map(m => m[1]),
    ])
    const undefinedNames = new Linter()
      .verify(script, {
        languageOptions: {
          ecmaVersion: 'latest',
          sourceType: 'script',
          globals: { ...globals.browser, homebridge: 'readonly' },
        },
        rules: { 'no-undef': 'error' },
      })
      .map(m => m.message.match(/'(\w+)'/)?.[1] ?? m.message)
      .filter(name => !known.has(name))
    expect(undefinedNames).toEqual([])
  })

  it('uses badge classes the Homebridge UI styles, so scene categories are visible', () => {
    // The UI hands plugin pages its Bootstrap 5 styles plus its own badge-primary.
    // Bootstrap 4's badge-secondary, badge-pill and badge-light are not in it, so
    // those badges rendered as white text on no background
    const html = readFileSync(
      fileURLToPath(new URL('./public/index.html', import.meta.url)),
      'utf8',
    )
    expect(html.match(/\bbadge-(?!primary\b)[a-z]+/g) ?? []).toEqual([])
  })

  it('lays out the scene picker without a grid row, so it does not overflow the settings window', () => {
    // A Bootstrap .row has negative side margins, which pushed the page 4px
    // wider than the window and gave the settings window a sideways scrollbar
    const html = readFileSync(
      fileURLToPath(new URL('./public/index.html', import.meta.url)),
      'utf8',
    )
    const scenes = html.slice(html.indexOf('<div id="pageScenes"'), html.indexOf('<div id="pageSupport"'))
    expect(scenes).not.toMatch(/class="[^"]*\brow\b/)
  })

  it('gives scene rows a dark hover colour in dark mode', () => {
    // Bootstrap's hover colour is near-white, which flashed against the dark rows
    const html = readFileSync(
      fileURLToPath(new URL('./public/index.html', import.meta.url)),
      'utf8',
    )
    const dark = html.slice(html.indexOf('.dark-mode {'), html.indexOf('</style>'))
    expect(dark).toMatch(/--bs-list-group-action-hover-bg: #3d3d3d/)
  })
})
