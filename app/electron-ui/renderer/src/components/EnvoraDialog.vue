<script setup>
import { ElDialog } from 'element-plus';
import EnvoraText from './EnvoraText';
defineOptions({ inheritAttrs: false });
</script>

<template>
  <ElDialog v-bind="$attrs" class="envora-designed-dialog">
    <template #header="scope"><slot name="header" v-bind="scope"><span :id="scope.titleId" :class="scope.titleClass"><EnvoraText :text="$attrs.title" /></span></slot></template>
    <slot />
    <template v-if="$slots.footer" #footer><slot name="footer" /></template>
  </ElDialog>
</template>
