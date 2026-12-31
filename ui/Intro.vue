<script setup lang="ts">
import { UiCard } from '@bwp91/plugin-ui-kit'
</script>

<template>
  <p>
    Enter your Govee credentials, your Govee OpenAPI key, or both on the next page.
  </p>
  <UiCard title="Good to Know">
    <ul class="uk-steps">
      <li>
        Govee may email you a code the first time the plugin logs in with your credentials. Please
        <a href="https://github.com/homebridge-plugins/homebridge-govee/wiki/AWS-Control" target="_blank" rel="noreferrer noopener">read this process</a>
        first if you plan to enter them.
      </li>
      <li>
        The OpenAPI key is optional. The plugin can use it for discovery, state and control where supported.
      </li>
    </ul>
  </UiCard>
</template>
