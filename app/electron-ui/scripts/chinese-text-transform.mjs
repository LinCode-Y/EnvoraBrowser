import { baseParse, createSimpleExpression, NodeTypes } from '@vue/compiler-dom';

// Keep Vue in charge of these text nodes, including updates and conditional
// branches. Post-render DOM rewriting would break Vue's node references.
export function chineseTextTransform(node, context) {
  if ([NodeTypes.TEXT, NodeTypes.INTERPOLATION].includes(node.type)) {
    if (node.type === NodeTypes.TEXT && !/\p{Script=Han}/u.test(node.content)) return;
    if (['script', 'style', 'textarea', 'option', 'pre', 'code'].includes(context.parent?.tag)) return;
    const replacement = baseParse('<EnvoraText :text="value" />').children[0];
    replacement.loc = node.loc;
    replacement.props[0].exp = node.type === NodeTypes.INTERPOLATION
      ? node.content
      : createSimpleExpression(JSON.stringify(node.content), false, node.loc);
    context.replaceNode(replacement);
  }
  // Element Plus renders column labels internally rather than as template text.
  if (node.type === NodeTypes.ELEMENT && node.tag === 'el-table-column') {
    const hasHeader = node.props.some(prop => prop.name === 'render-header' || prop.arg?.content === 'render-header')
      || node.children.some(child => child.props?.some(prop => prop.name === 'slot' && prop.arg?.content === 'header'));
    const hasLabel = node.props.some(prop => prop.name === 'label' || prop.arg?.content === 'label');
    if (hasLabel && !hasHeader) node.children.push(baseParse('<template #header="{ column }"><EnvoraText :text="column.label" /></template>').children[0]);
  }
  if (node.type === NodeTypes.ELEMENT) {
    if (node.tag === 'el-select' && !node.children.some(child => child.props?.some(prop => prop.name === 'slot' && prop.arg?.content === 'label'))) {
      node.children.push(baseParse('<template #label="{ label }"><EnvoraText :text="label" /></template>').children[0]);
    }
    const slotName = { 'el-form-item': 'label', 'el-tab-pane': 'label', 'el-option': 'default', 'el-radio': 'default', 'el-checkbox': 'default' }[node.tag];
    const label = node.props.find(prop => prop.name === 'label' || prop.arg?.content === 'label');
    const hasSlot = node.children.some(child => child.props?.some(prop => prop.name === 'slot' && (prop.arg?.content || 'default') === slotName));
    const hasContent = node.children.some(child => child.type !== NodeTypes.COMMENT && !(child.type === NodeTypes.TEXT && !child.content.trim()));
    if (slotName && label && !hasSlot && !(slotName === 'default' && hasContent)) {
      const slot = baseParse(`<template #${slotName}><EnvoraText :text="value" /></template>`).children[0];
      // Added children still pass through Vue's expression/scope transforms.
      slot.children[0].props[0].exp = createSimpleExpression(
        label.type === NodeTypes.ATTRIBUTE ? JSON.stringify(label.value?.content || '') : label.exp.loc.source,
        false, label.loc
      );
      node.children.push(slot);
    }
  }
}
