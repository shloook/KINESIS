export interface FuzzyResult {
  matched: boolean;
  score: number;
}

export function fuzzyScore(query: string, target: string): FuzzyResult {
  const q = query.trim().toLowerCase();
  if (!q) return { matched: true, score: 1 };

  const t = target.toLowerCase();
  if (t === q) return { matched: true, score: 1000 };
  if (t.startsWith(q)) return { matched: true, score: 650 + Math.max(0, 100 - t.length) };

  const subIdx = t.indexOf(q);
  if (subIdx !== -1) {
    const wordBoundaryBonus = subIdx === 0 || /[\s\-_/.:]/.test(t[subIdx - 1]) ? 120 : 0;
    return { matched: true, score: 350 + wordBoundaryBonus - subIdx * 2 };
  }

  // Subsequence fuzzy match
  let qi = 0;
  let score = 0;
  let consecutive = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      consecutive += 1;
      const boundary = ti === 0 || /[\s\-_/.:]/.test(t[ti - 1]) ? 22 : 0;
      score += 10 + consecutive * 8 + boundary;
      qi += 1;
    } else {
      consecutive = 0;
    }
  }

  if (qi < q.length) {
    return { matched: false, score: 0 };
  }

  return { matched: true, score };
}

export function formatRelativeTime(timestamp: number): string {
  const diff = Math.max(0, Date.now() - timestamp);
  const secs = Math.floor(diff / 1000);
  if (secs < 45) return 'just now';
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, idx);
  return `${value.toFixed(value >= 10 || idx === 0 ? 0 : 1)} ${units[idx]}`;
}
