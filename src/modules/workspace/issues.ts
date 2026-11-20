export type Issue = { title: string; detail?: string; href?: string; linkLabel?: string };
export type GroupedIssue = Issue & { count: number };
export const issueVisibleLimit = 5;

/** Merge identical issues so repeated reasons read as one line with a count. */
export function groupIssues(items: Issue[]): GroupedIssue[] {
  const grouped = new Map<string, GroupedIssue>();
  for (const item of items) {
    const key = `${item.title}\u0000${item.detail ?? ""}\u0000${item.href ?? ""}`;
    const found = grouped.get(key);
    if (found) found.count += 1; else grouped.set(key, { ...item, count: 1 });
  }
  return [...grouped.values()];
}
export function splitIssues<T>(items: T[], limit = issueVisibleLimit) {
  return { visible: items.slice(0, limit), hidden: items.slice(limit) };
}
