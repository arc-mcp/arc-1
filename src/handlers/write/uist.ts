/** SAP compares page names without trailing ASCII spaces and preserves letter case. */
export function hasDuplicateUistPages(source: unknown): boolean {
  const pages = (source as { pages?: unknown } | null)?.pages;
  if (!Array.isArray(pages)) return false;

  const names = new Set<string>();
  for (const page of pages) {
    const name: unknown = page?.name;
    if (typeof name !== 'string') continue;
    let end = name.length;
    while (end > 0 && name[end - 1] === ' ') end--;
    const key = name.slice(0, end);
    if (names.has(key)) return true;
    names.add(key);
  }
  return false;
}
