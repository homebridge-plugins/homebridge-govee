<script setup lang="ts">
/** How many devices use each way to reach them. */
import type { Device } from '@bwp91/plugin-ui-kit'

import { UiCard } from '@bwp91/plugin-ui-kit'
import { computed } from 'vue'

const props = defineProps<{ devices: Device[] }>()

const active = computed(() => [
  ['LAN', 'useLanControl'],
  ['AWS', 'useAwsControl'],
  ['OpenAPI', 'useOpenApiControl'],
  ['Bluetooth', 'useBleControl'],
].flatMap(([name, key]) => {
  const count = props.devices.filter(device => device.context[key]).length
  return count
    ? [`${name} (${count})`]
    : []
}).join(', ') || 'None')
</script>

<template>
  <UiCard title="Connection Overview">
    <div>Active Connections: <span class="uk-hint">{{ active }}</span></div>
    <div>Send Priority: <span class="uk-hint">LAN → AWS → OpenAPI → Bluetooth</span></div>
    <div>Total Devices: <span class="uk-hint">{{ devices.length }}</span></div>
  </UiCard>
</template>
