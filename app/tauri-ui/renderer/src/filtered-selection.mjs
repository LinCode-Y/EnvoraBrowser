// Merge a page in one pass, keeping earlier selections in their original order.
export function setPageSelected(selection, pageRows, checked) {
  const byId = new Map(selection.map(row => [row.id, row]));
  for (const row of pageRows) {
    if (checked) byId.set(row.id, row);
    else byId.delete(row.id);
  }
  return [...byId.values()];
}

// Fetch every filtered page before changing selection. A cancelled or stale
// request must never silently apply partial results to another table/filter.
export async function collectFilteredSelection(fetchPage, isCurrent = () => true) {
  const rows = new Map();
  const pageSize = 100;
  let received = 0;
  for (let page = 1; ; page += 1) {
    if (!isCurrent()) return null;
    const result = await fetchPage({ page, pageSize });
    if (!isCurrent()) return null;
    const batch = Array.isArray(result) ? result : result?.rows;
    if (!Array.isArray(batch)) throw new Error('无法读取完整筛选结果，请重试。');
    const before = rows.size;
    for (const row of batch) if (row?.id != null) rows.set(String(row.id), row);
    received += batch.length;
    const total = Array.isArray(result) ? batch.length : Number(result.total);
    if (!Number.isFinite(total) || total < 0) throw new Error('筛选结果数量无效，请刷新后重试。');
    if (received >= total) {
      if (rows.size < total) throw new Error('筛选结果发生变化，请刷新后重试。');
      return [...rows.values()];
    }
    if (rows.size === before) throw new Error('筛选结果发生变化，请刷新后重试。');
  }
}
