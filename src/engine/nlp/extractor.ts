/**
 * Pluggable 100% local NLP & heuristic entity/topic extractor.
 * Uses stop-word filtered TF-style scoring, capitalization/acronym NER heuristics,
 * and deterministic topic taxonomy matching — zero cloud calls or external APIs.
 */
export interface ExtractedConcept {
  label: string;
  score: number;
}

export interface ExtractionResult {
  entities: ExtractedConcept[];
  topics: ExtractedConcept[];
}

export interface ContextExtractor {
  extract(input: { url: string; title: string; snippet: string; domain: string }): ExtractionResult;
}

const STOP_WORDS = new Set([
  'the', 'be', 'to', 'of', 'and', 'a', 'in', 'that', 'have', 'i', 'it', 'for', 'not',
  'on', 'with', 'he', 'as', 'you', 'do', 'at', 'this', 'but', 'his', 'by', 'from',
  'they', 'we', 'say', 'her', 'she', 'or', 'an', 'will', 'my', 'one', 'all', 'would',
  'there', 'their', 'what', 'so', 'up', 'out', 'if', 'about', 'who', 'get', 'which',
  'go', 'me', 'when', 'make', 'can', 'like', 'time', 'no', 'just', 'him', 'know',
  'take', 'into', 'your', 'some', 'could', 'them', 'see', 'other', 'than', 'then',
  'now', 'only', 'come', 'its', 'over', 'also', 'after', 'use', 'two', 'how', 'our',
  'work', 'first', 'well', 'way', 'even', 'new', 'want', 'because', 'any', 'these',
  'give', 'most', 'us', 'is', 'are', 'was', 'were', 'been', 'has', 'had', 'more',
  'very', 'here', 'where', 'such', 'may', 'using', 'used', 'home', 'page', 'docs',
  'sign', 'login', 'menu', 'skip', 'content', 'cookie', 'cookies', 'privacy', 'terms',
  'copyright', 'rights', 'reserved', 'read', 'learn', 'click', 'view', 'more', 'www',
  'com', 'org', 'net', 'http', 'https',
]);

const KNOWN_TECH_ENTITIES = new Map<string, string>([
  ['electron', 'Electron'],
  ['react', 'React'],
  ['typescript', 'TypeScript'],
  ['javascript', 'JavaScript'],
  ['vite', 'Vite'],
  ['tailwind', 'Tailwind CSS'],
  ['sqlite', 'SQLite'],
  ['fts5', 'FTS5'],
  ['postgresql', 'PostgreSQL'],
  ['graphql', 'GraphQL'],
  ['rust', 'Rust'],
  ['python', 'Python'],
  ['golang', 'Go'],
  ['nodejs', 'Node.js'],
  ['node.js', 'Node.js'],
  ['webcontentsview', 'WebContentsView'],
  ['chromium', 'Chromium'],
  ['webgl', 'WebGL'],
  ['wasm', 'WebAssembly'],
  ['webassembly', 'WebAssembly'],
  ['kubernetes', 'Kubernetes'],
  ['docker', 'Docker'],
  ['pytorch', 'PyTorch'],
  ['tensorflow', 'TensorFlow'],
  ['openai', 'OpenAI'],
  ['deepmind', 'DeepMind'],
  ['github', 'GitHub'],
  ['mdn', 'MDN'],
  ['oauth', 'OAuth'],
  ['aes-256-gcm', 'AES-256-GCM'],
  ['zod', 'Zod'],
  ['d3', 'D3.js'],
  ['d3-force', 'd3-force'],
]);

const TOPIC_RULES: Array<{ topic: string; keywords: string[] }> = [
  {
    topic: 'Engineering & Code',
    keywords: [
      'typescript', 'javascript', 'react', 'electron', 'node', 'api', 'sdk', 'git',
      'github', 'compiler', 'database', 'sqlite', 'sql', 'repository', 'commit',
      'function', 'component', 'algorithm', 'frontend', 'backend', 'runtime', 'build',
    ],
  },
  {
    topic: 'AI & Neural Systems',
    keywords: [
      'neural', 'model', 'llm', 'embedding', 'transformer', 'machine', 'learning',
      'inference', 'vector', 'semantic', 'context', 'graph', 'knowledge', 'agent',
      'pytorch', 'tensorflow', 'token', 'reasoning',
    ],
  },
  {
    topic: 'Security & Privacy',
    keywords: [
      'security', 'privacy', 'encryption', 'aes', 'cipher', 'keychain', 'tracker',
      'fingerprint', 'sandbox', 'isolation', 'csrf', 'xss', 'tls', 'zero-knowledge',
      'cryptography', 'audit', 'vulnerability', 'cookie',
    ],
  },
  {
    topic: 'Design & UX',
    keywords: [
      'design', 'typography', 'layout', 'css', 'tailwind', 'theme', 'palette',
      'accessibility', 'animation', 'figma', 'canvas', 'visualizer', 'interface', 'ux',
      'ui', 'dark-mode',
    ],
  },
  {
    topic: 'Systems & Cloud',
    keywords: [
      'linux', 'macos', 'windows', 'arm64', 'x64', 'kernel', 'container', 'docker',
      'kubernetes', 'ipc', 'process', 'memory', 'thread', 'latency', 'performance',
      'wal', 'filesystem',
    ],
  },
  {
    topic: 'Documentation',
    keywords: [
      'documentation', 'guide', 'reference', 'manual', 'tutorial', 'specification',
      'rfc', 'docs', 'mdn', 'quickstart', 'architecture', 'overview',
    ],
  },
  {
    topic: 'Science & Research',
    keywords: [
      'paper', 'research', 'arxiv', 'experiment', 'theorem', 'dataset', 'benchmark',
      'abstract', 'journal', 'analysis', 'physics', 'biology', 'math',
    ],
  },
];

export class LocalHeuristicExtractor implements ContextExtractor {
  extract(input: { url: string; title: string; snippet: string; domain: string }): ExtractionResult {
    const titleText = input.title || '';
    const bodyText = `${titleText} ${titleText} ${input.snippet || ''} ${input.domain}`;
    const entityScores = new Map<string, { label: string; score: number }>();

    const bump = (key: string, label: string, delta: number) => {
      const normalized = key.trim().toLowerCase();
      if (!normalized || normalized.length < 2 || STOP_WORDS.has(normalized)) return;
      const prev = entityScores.get(normalized);
      if (prev) {
        prev.score += delta;
      } else {
        entityScores.set(normalized, { label, score: delta });
      }
    };

    // 1. Canonical tech entities lookup
    const words = bodyText.toLowerCase().split(/[^a-z0-9.+-]+/).filter(Boolean);
    for (const word of words) {
      const canonical = KNOWN_TECH_ENTITIES.get(word);
      if (canonical) {
        bump(canonical, canonical, 2.2);
      }
    }

    // 2. Heuristic NER: capitalized phrases & technical acronyms inside title/snippet
    const combinedRaw = `${titleText}. ${input.snippet || ''}`;
    const properNounMatches = combinedRaw.match(/\b[A-Z][a-zA-Z0-9]+(?:\s+[A-Z][a-zA-Z0-9]+){0,2}\b/g) ?? [];
    for (const match of properNounMatches) {
      const clean = match.trim();
      if (clean.length < 3 || clean.length > 32) continue;
      if (STOP_WORDS.has(clean.toLowerCase())) continue;
      const inTitle = titleText.includes(clean);
      bump(clean, clean, inTitle ? 2.4 : 1.0);
    }

    const acronymMatches = combinedRaw.match(/\b[A-Z]{2,6}\b/g) ?? [];
    for (const acr of acronymMatches) {
      if (STOP_WORDS.has(acr.toLowerCase()) || acr === 'HTTP' || acr === 'HTTPS' || acr === 'WWW') continue;
      bump(acr, acr, 1.4);
    }

    // 3. TF-style high-signal keyword extraction from title
    const titleTokens = titleText
      .split(/[^a-zA-Z0-9_-]+/)
      .filter((t) => t.length >= 4 && !STOP_WORDS.has(t.toLowerCase()));
    for (const tok of titleTokens) {
      const lower = tok.toLowerCase();
      if (!entityScores.has(lower)) {
        const display = tok[0].toUpperCase() + tok.slice(1);
        bump(lower, display, 1.3);
      }
    }

    const entities = Array.from(entityScores.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, 6)
      .map((e) => ({ label: e.label, score: Math.round(e.score * 100) / 100 }));

    // 4. Topic classification
    const lowerCorpus = `${input.url} ${bodyText}`.toLowerCase();
    const topicHits: ExtractedConcept[] = [];
    for (const rule of TOPIC_RULES) {
      let hits = 0;
      for (const kw of rule.keywords) {
        if (lowerCorpus.includes(kw)) hits += 1;
      }
      if (hits >= 2 || (hits === 1 && rule.topic === 'Documentation' && /\/docs\b|developer\./i.test(input.url))) {
        topicHits.push({ label: rule.topic, score: hits });
      }
    }

    const topics = topicHits
      .sort((a, b) => b.score - a.score)
      .slice(0, 3)
      .map((t) => ({ label: t.label, score: t.score }));

    if (topics.length === 0) {
      topics.push({ label: 'Web Browsing', score: 1 });
    }

    return { entities, topics };
  }
}
