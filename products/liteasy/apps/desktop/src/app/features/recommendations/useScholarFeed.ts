import { useMemo, useState } from "react";
import type { RecommendationItem } from "./recommendation.types";

const normalize = (name: string) => name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const identity = (item: RecommendationItem) => item.canonicalId || item.id;
type Follows = { names: string[]; seen: string[] };

function load(key: string): Follows {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    const strings = (list: unknown): list is string[] => Array.isArray(list) && list.every((x) => typeof x === "string");
    if (strings(value?.names) && strings(value?.seen)) return { names: value.names, seen: value.seen };
  } catch { /* Storage may be unavailable in a private window. */ }
  return { names: [], seen: [] };
}

/** Reuse the active discovery stream. Do not send the follow list to a provider. */
export function useScholarFeed(scope: string, items: RecommendationItem[]) {
  const key = "liteasy.followed-scholars.v1:" + encodeURIComponent(scope);
  const [snapshot, setSnapshot] = useState(() => ({ key, data: load(key), warning: "" }));
  const current = snapshot.key === key ? snapshot : { key, data: load(key), warning: "" };
  const { names, seen } = current.data;
  const followed = useMemo(() => new Set(names.map(normalize)), [names]);
  const isFollowed = (name: string) => followed.has(normalize(name));
  const papers = useMemo(() => {
    const unique = new Map<string, RecommendationItem>();
    for (const item of items) {
      if (item.authors?.some((name) => followed.has(normalize(name)))) unique.set(identity(item), item);
    }
    const date = (item: RecommendationItem) => item.publishedAt || String(item.publishedYear || item.discoveredAt);
    return [...unique.values()].sort((a, b) => date(b).localeCompare(date(a)));
  }, [items, followed]);
  const viewed = useMemo(() => new Set(seen), [seen]);
  const unread = papers.filter((item) => !viewed.has(identity(item)));
  function save(next: Follows) {
    let warning = "";
    try { localStorage.setItem(key, JSON.stringify(next)); }
    catch { warning = "无法保存关注变化，仅在本次浏览生效。"; }
    setSnapshot({ key, data: next, warning });
  }
  function toggle(name: string) {
    if (!name.trim()) return;
    const next = isFollowed(name) ? names.filter((value) => normalize(value) !== normalize(name)) : [...names, name.trim()];
    save({ names: next, seen: next.length ? seen : [] });
  }
  function markSeen(rows: RecommendationItem[]) {
    const ids = new Set(rows.map(identity));
    save({ names, seen: [...seen.filter((id) => !ids.has(id)), ...ids].slice(-2000) });
  }
  return { names, papers, unread, toggle, isFollowed, markSeen, warning: current.warning };
}
