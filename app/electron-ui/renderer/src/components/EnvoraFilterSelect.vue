<script>
import { defineComponent, h, ref, Fragment, cloneVNode } from "vue";
import { ElSelect, ElInput } from "element-plus";
import { Search } from "@element-plus/icons-vue";
import { chineseText } from './EnvoraText';
export default defineComponent({
  inheritAttrs: false,
  setup(_, { attrs, slots }) {
    const query = ref("");
    function filter(nodes) {
      return nodes.flatMap(node => {
        if (node.type === Fragment && Array.isArray(node.children)) {
          return [cloneVNode(node, {}, false)].map(copy => { copy.children = filter(node.children); return copy; });
        }
        if (node.props && 'label' in node.props && query.value && !String(node.props.label).toLocaleLowerCase().includes(query.value.trim().toLocaleLowerCase())) return [];
        return [node];
      });
    }
    return () => h(ElSelect, { ...attrs, popperClass: [attrs.popperClass || attrs['popper-class'], 'envora-filter-select-popper'].filter(Boolean).join(' '), onVisibleChange: value => { if (!value) query.value = ""; attrs.onVisibleChange?.(value); } }, {
      ...slots,
      label: slots.label || (({ label }) => chineseText(label)),
      header: () => h(ElInput, { modelValue: query.value, 'onUpdate:modelValue': value => query.value = value, placeholder: '搜索选项', clearable: true, prefixIcon: Search, class: 'envora-select-search', onKeydown: e => e.stopPropagation(), onClick: e => e.stopPropagation() }),
      default: () => filter(slots.default?.() || [])
    });
  }
});
</script>
