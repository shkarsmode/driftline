/**
 * Save a file from the running game. In development the Vite dev server writes it into the
 * repository (docs/showcase or docs/telemetry); in a production build the browser downloads it.
 */
export async function devSave(relPath: string, data: Blob | string): Promise<string> {
  const blob = typeof data === 'string' ? new Blob([data], { type: 'application/json' }) : data;
  if (import.meta.env.DEV) {
    const res = await fetch(`/__dev/save?file=${encodeURIComponent(relPath)}`, { method: 'POST', body: blob });
    if (!res.ok) throw new Error(`save failed: ${res.status}`);
    return relPath;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = relPath.split('/').pop() ?? 'file';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  return a.download;
}

export function stamp() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
