import { previousNamespace } from "./legacy-namespace";

export const bookmarks = "ranchlab-stars-v1";

export function readBookmarks() {
  const marker = `${bookmarks}:migrated`;
  const current = localStorage.getItem(bookmarks);
  const previous =
    current === null && localStorage.getItem(marker) === null
      ? localStorage.getItem(`${previousNamespace}-stars-v1`)
      : null;
  const list: unknown = JSON.parse(current ?? previous ?? "[]");
  if (
    !(Array.isArray(list) && list.every((mint) => typeof mint === "string"))
  ) {
    return [];
  }
  if (previous !== null) {
    try {
      localStorage.setItem(bookmarks, previous);
      localStorage.setItem(marker, "1");
    } catch {
      // Keep the list usable even if the copy exceeds the storage quota.
    }
  }
  return list;
}
