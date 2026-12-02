// Coordinates are physical pixels, converted from the chosen display by Electron.
function windowPlacements(area, count, { mode = 'tile', autoSize = true, width = 900, height = 650, scaleFactor = 1 } = {}) {
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error('请选择 1 至 100 个窗口');
  if (!['tile', 'cascade', 'columns', 'grid', 'single'].includes(mode)) throw new Error('无效的排列方式');
  const { x, y } = area, w = Math.floor(area.width), h = Math.floor(area.height);
  if (!(w > 0 && h > 0)) throw new Error('显示器可用区域无效');
  if (mode === 'single' && count !== 1) throw new Error('单窗口模式只能选择一个环境');
  if (mode === 'grid' && count > 4) throw new Error('四宫格最多选择四个环境');
  if (!autoSize && (![width, height].every(Number.isFinite) || width < 160 || height < 120)) throw new Error('窗口宽高无效');
  if (mode === 'cascade') {
    const scale = Number.isFinite(scaleFactor) && scaleFactor > 0 ? scaleFactor : 1;
    const margin = Math.min(Math.round(24 * scale), Math.floor(Math.min(w, h) * .03));
    const availableWidth = autoSize ? w - margin * 2 : w;
    const availableHeight = autoSize ? h - margin * 2 : h;
    // Cap large-screen windows at a comfortable desktop size; scale down together on small screens.
    const reserve = Math.min((count - 1) * Math.round(40 * scale), Math.floor(Math.min(availableWidth, availableHeight) * .18));
    const fit = Math.min(1, (availableWidth - reserve) / (1200 * scale), (availableHeight - reserve) / (800 * scale));
    const cw = autoSize ? Math.floor(1200 * scale * fit) : Math.min(w, width);
    const ch = autoSize ? Math.floor(800 * scale * fit) : Math.min(h, height);
    const step = count > 1 ? Math.max(0, Math.min(Math.round(40 * scale), Math.floor((availableWidth - cw) / (count - 1)), Math.floor((availableHeight - ch) / (count - 1)))) : 0;
    const left = x + Math.floor((w - cw - (count - 1) * step) / 2);
    const top = y + Math.floor((h - ch - (count - 1) * step) / 2);
    // Master is the frontmost window; place it last in the diagonal so rear title bars remain visible.
    return Array.from({ length: count }, (_, i) => ({ x: left + (count - 1 - i) * step, y: top + (count - 1 - i) * step, width: cw, height: ch }));
  }
  const cols = mode === 'single' ? 1 : ['columns', 'grid'].includes(mode) ? Math.min(2, count) : Math.ceil(Math.sqrt(count * w / h));
  const columns = Math.min(count, cols), rows = mode === 'grid' ? 2 : Math.ceil(count / columns);
  const cw = Math.floor(w / columns), ch = Math.floor(h / rows);
  if (cw < 160 || ch < 120) throw new Error('所选窗口过多，当前显示器无法完整平铺，请减少窗口或选择重叠排列');
  if (!autoSize && (width > cw || height > ch)) throw new Error('指定大小无法完整平铺，请减小尺寸或开启自动调整');
  return Array.from({ length: count }, (_, i) => ({ x: x + i % columns * cw, y: y + Math.floor(i / columns) * ch, width: autoSize ? cw : width, height: autoSize ? ch : height }));
}
module.exports = { windowPlacements };
