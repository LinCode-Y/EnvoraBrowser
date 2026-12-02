import { h, toDisplayString } from 'vue';

// Render separate runs; never insert spacing characters into the actual text.
export function chineseText(value) {
  const text = toDisplayString(value);
  if (!/\p{Script=Han}/u.test(text)) return text;
  return h('envora-text', null, text.split(/(\p{Script=Han}+)/u).filter(Boolean).map(run =>
    /\p{Script=Han}/u.test(run)
      ? h('span', { class: 'envora-chinese-text' }, run)
      : run
  ));
}

export default {
  name: 'EnvoraText',
  props: ['text'],
  setup: props => () => chineseText(props.text),
};
