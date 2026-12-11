export function toNumber(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function trimZeros(value: string): string {
  return value.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
}

export function formatTokens(value: number | null | undefined): string {
  const n = toNumber(value);
  const abs = Math.abs(n);
  if (abs >= 1e9) return `${trimZeros((n / 1e9).toFixed(2))}B`;
  if (abs >= 1e6) return `${trimZeros((n / 1e6).toFixed(1))}M`;
  if (abs >= 1e3) return `${trimZeros((n / 1e3).toFixed(0))}k`;
  return String(Math.round(n));
}

export function formatExact(value: number | null | undefined): string {
  return Math.round(toNumber(value)).toLocaleString('zh-CN');
}

export function formatPercent(value: number | null | undefined, digits = 2): string {
  return `${(toNumber(value) * 100).toFixed(digits)}%`;
}

export function formatRank(rank: number | null | undefined): string {
  return String(Math.max(1, Math.round(toNumber(rank))));
}

export function formatDateLabel(date: string | null | undefined): string {
  if (typeof date !== 'string') return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(date)) return `${date.slice(5, 7)}-${date.slice(8, 10)}`;
  return date;
}

export function formatDateTime(value: string | null | undefined): string {
  if (typeof value !== 'string' || value.length === 0) return '暂无同步';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '暂无同步';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())} ${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}
