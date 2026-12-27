import crypto from 'node:crypto';
import {
  BUILTIN_SEARCH_ENGINES,
  DEFAULT_SEARCH_ENGINE_ID,
  findProviderById,
  findProviderByKeyword,
  validateSearchEngineInput,
  type CustomSearchEngineInput,
  type SearchEngineProvider,
} from '@shared/search';

export interface SearchMutationResult {
  ok: boolean;
  error?: string;
  fieldErrors?: Partial<Record<'name' | 'keyword' | 'urlTemplate' | 'suggestUrl', string>>;
  provider?: SearchEngineProvider;
  providers: SearchEngineProvider[];
  defaultEngineId: string;
}

/**
 * Authoritative search engine registry owned by the Electron core process.
 * Manages built-in providers, validated custom providers, and default selection.
 */
export class SearchEngineRegistry {
  private customProviders: SearchEngineProvider[];
  private defaultEngineId: string;

  constructor(
    initialCustom: SearchEngineProvider[] = [],
    initialDefaultId: string = DEFAULT_SEARCH_ENGINE_ID
  ) {
    // Only keep valid persisted custom providers; ignore stale builtin overrides.
    this.customProviders = initialCustom
      .filter((p) => p && !p.builtin && typeof p.urlTemplate === 'string' && p.urlTemplate.includes('%s'))
      .map((p) => ({ ...p, builtin: false }));

    const all = this.getAll();
    this.defaultEngineId = all.some((p) => p.id === initialDefaultId)
      ? initialDefaultId
      : DEFAULT_SEARCH_ENGINE_ID;
  }

  getAll(): SearchEngineProvider[] {
    return [...BUILTIN_SEARCH_ENGINES, ...this.customProviders];
  }

  getCustom(): SearchEngineProvider[] {
    return this.customProviders;
  }

  getDefaultId(): string {
    return this.defaultEngineId;
  }

  getActive(): SearchEngineProvider {
    return findProviderById(this.getAll(), this.defaultEngineId);
  }

  findByKeyword(keyword: string): SearchEngineProvider | undefined {
    return findProviderByKeyword(this.getAll(), keyword);
  }

  setDefault(id: string): SearchMutationResult {
    const all = this.getAll();
    const match = all.find((p) => p.id === id);
    if (!match) {
      return {
        ok: false,
        error: `Search provider not found: ${id}`,
        providers: all,
        defaultEngineId: this.defaultEngineId,
      };
    }
    this.defaultEngineId = match.id;
    return {
      ok: true,
      provider: match,
      providers: all,
      defaultEngineId: this.defaultEngineId,
    };
  }

  addCustom(input: CustomSearchEngineInput): SearchMutationResult {
    const validation = validateSearchEngineInput(input, this.getAll());
    if (!validation.valid || !validation.normalized) {
      return {
        ok: false,
        error: Object.values(validation.errors)[0] ?? 'Invalid search provider configuration.',
        fieldErrors: validation.errors,
        providers: this.getAll(),
        defaultEngineId: this.defaultEngineId,
      };
    }

    const slug = validation.normalized.keyword || 'custom';
    const provider: SearchEngineProvider = {
      id: `custom-${slug}-${crypto.randomUUID().slice(0, 6)}`,
      ...validation.normalized,
      builtin: false,
    };
    this.customProviders = [...this.customProviders, provider];
    return {
      ok: true,
      provider,
      providers: this.getAll(),
      defaultEngineId: this.defaultEngineId,
    };
  }

  updateCustom(id: string, input: CustomSearchEngineInput): SearchMutationResult {
    const idx = this.customProviders.findIndex((p) => p.id === id);
    if (idx === -1) {
      return {
        ok: false,
        error: 'Custom search engine not found.',
        providers: this.getAll(),
        defaultEngineId: this.defaultEngineId,
      };
    }

    const validation = validateSearchEngineInput(input, this.getAll(), id);
    if (!validation.valid || !validation.normalized) {
      return {
        ok: false,
        error: Object.values(validation.errors)[0] ?? 'Invalid search provider configuration.',
        fieldErrors: validation.errors,
        providers: this.getAll(),
        defaultEngineId: this.defaultEngineId,
      };
    }

    const updated: SearchEngineProvider = {
      id,
      ...validation.normalized,
      builtin: false,
    };
    const next = [...this.customProviders];
    next[idx] = updated;
    this.customProviders = next;

    return {
      ok: true,
      provider: updated,
      providers: this.getAll(),
      defaultEngineId: this.defaultEngineId,
    };
  }

  deleteCustom(id: string): SearchMutationResult {
    const exists = this.customProviders.some((p) => p.id === id);
    if (!exists) {
      return {
        ok: false,
        error: 'Cannot delete built-in or unknown search engine.',
        providers: this.getAll(),
        defaultEngineId: this.defaultEngineId,
      };
    }

    this.customProviders = this.customProviders.filter((p) => p.id !== id);
    if (this.defaultEngineId === id) {
      this.defaultEngineId = DEFAULT_SEARCH_ENGINE_ID;
    }
    return {
      ok: true,
      providers: this.getAll(),
      defaultEngineId: this.defaultEngineId,
    };
  }
}
