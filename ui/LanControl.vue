<script setup lang="ts">
/** Turns LAN Control of a light on or off. The server sends this to the light itself, so it does not wait for Save. */
import type { Device } from '@bwp91/plugin-ui-kit'

import { ActionRow, getHost, request } from '@bwp91/plugin-ui-kit'
import { computed, onMounted, reactive, ref } from 'vue'

const props = defineProps<{ device: Device }>()

interface Light {
  canToggleLan: boolean
  deviceId: string
  lanDisable: boolean
}

const lights = ref<Light[]>([])
/** What the lights answered since the page was opened, by device id. */
const answers = reactive<Record<string, { isOn?: boolean, message?: string, unsupported?: boolean }>>({})
const isBusy = ref(false)

const id = computed<string>(() => props.device.context.gvDeviceId)
const light = computed(() => lights.value.find(x => x.deviceId === id.value))
const isOn = computed(() => answers[id.value]?.isOn ?? !!props.device.context.useLanControl)
const isShown = computed(() => light.value?.canToggleLan && (isOn.value || !light.value.lanDisable))

async function toggle(): Promise<void> {
  const { context } = props.device
  const deviceId = id.value
  const enable = !isOn.value
  const { toast } = getHost()
  isBusy.value = true
  try {
    const result = await request('/setLanControl', { deviceId, enable })
    const outcome = result?.outcome ?? 'unsupported'
    const message = result?.message || 'Unexpected response from device.'
    const answer = { ...answers[deviceId], message, unsupported: false }
    if (outcome === 'enabled') {
      answer.isOn = true
      toast.success(message, 'LAN Control')
    } else if (outcome === 'disabled') {
      answer.isOn = false
      toast.info(message, 'LAN Control')
      Object.assign(context, { hasLanControl: false, ipAddress: undefined, useLanControl: false })
    } else if (outcome === 'firmware_disallowed' || outcome === 'unsupported') {
      answer.unsupported = true
      toast.warning(message, 'LAN Control')
    } else {
      if (outcome === 'disable_failed') {
        answer.isOn = true
      }
      toast.error(message, 'LAN Control')
    }
    answers[deviceId] = answer
  } catch (error: any) {
    const message = error?.message || 'Could not update LAN Control.'
    // 409: another request to this light is still busy, so this says nothing about the light
    if (error?.status !== 409) {
      answers[deviceId] = { ...answers[deviceId], message, unsupported: false }
    }
    toast.error(message, 'LAN Control')
  } finally {
    isBusy.value = false
  }
}

onMounted(async () => {
  try {
    const answer = await request('/getSceneLights')
    lights.value = Array.isArray(answer)
      ? answer
      : []
  } catch {
    // No button then
  }
})
</script>

<template>
  <ActionRow
    v-if="isShown"
    :title="isOn ? 'Turn Off LAN Control' : 'Turn On LAN Control'"
    :text="isOn
      ? 'Disable LAN Control on this light via AWS.'
      : 'Enable LAN Control on this light via AWS (opens local UDP control on your network).'"
    :button-text="isBusy ? '...' : isOn ? 'Turn Off' : 'Turn On'"
    :disabled="isBusy || answers[id]?.unsupported"
    @run="toggle"
  >
    <div v-if="answers[id]?.message" class="small mt-1" role="status">
      {{ answers[id].message }}
    </div>
  </ActionRow>
</template>
