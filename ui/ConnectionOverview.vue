<script setup lang="ts">
/** How many devices use each way to reach them. */
import type { Device } from '@bwp91/plugin-ui-kit'

import { computed } from 'vue'

const props = defineProps<{ devices: Device[] }>()

const active = computed(() => [
  ['LAN', 'useLanControl'],
  ['AWS', 'useAwsControl'],
  ['OpenAPI', 'useOpenApiControl'],
  ['BLE', 'useBleControl'],
].flatMap(([name, key]) => {
  const count = props.devices.filter(device => device.context[key]).length
  return count
    ? [`${name} (${count})`]
    : []
}).join(', ') || 'None')
</script>

<template>
  <div class="border rounded p-3 mb-4 small">
    <h6>Connection Overview</h6>
    <div><strong>Active connections:</strong> {{ active }}</div>
    <div><strong>Send priority:</strong> LAN → AWS → OpenAPI → BLE</div>
    <div><strong>Total devices:</strong> {{ devices.length }}</div>
  </div>
</template>
