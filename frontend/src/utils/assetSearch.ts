import type { Asset } from '@/types/contracts';

/** Normalise like the backend resolver: lowercase, '-'/'_' → space, strip punctuation, collapse spaces. */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[-_]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface AssetMatch {
  asset: Asset;
  score: number;
  matchedOn: string;
}

/**
 * Client-side instant filter for the global search box (name / tag / alias).
 * The authoritative resolver is GET /api/assets/resolve; this only ranks the already-loaded list.
 */
export function searchAssets(assets: Asset[], query: string, limit = 8): AssetMatch[] {
  const q = normalize(query);
  if (!q) return [];
  const compactQ = q.replace(/ /g, '');
  const out: AssetMatch[] = [];
  for (const asset of assets) {
    const fields: [string, string][] = [
      [asset.name, 'name'],
      [asset.assetId, 'tag'],
      ...asset.aliases.map((a) => [a.alias, `alias "${a.alias}"`] as [string, string]),
    ];
    let best: AssetMatch | null = null;
    for (const [raw, label] of fields) {
      const f = normalize(raw);
      const compactF = f.replace(/ /g, '');
      let score = 0;
      if (f === q || compactF === compactQ) score = 1;
      else if (f.startsWith(q) || compactF.startsWith(compactQ)) score = 0.9;
      else if (f.split(' ').some((w) => w.startsWith(q))) score = 0.8;
      else if (f.includes(q) || compactF.includes(compactQ)) score = 0.7;
      else {
        const tokens = q.split(' ');
        const hits = tokens.filter((t) => f.includes(t)).length;
        if (hits > 0) score = 0.5 * (hits / tokens.length);
      }
      if (score > 0 && (!best || score > best.score)) best = { asset, score, matchedOn: label };
    }
    if (best) out.push(best);
  }
  return out.sort((a, b) => b.score - a.score || a.asset.name.localeCompare(b.asset.name)).slice(0, limit);
}
