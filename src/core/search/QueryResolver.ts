import type { QueryClassification, SearchEngineProvider } from '@shared/search';
import {
  classifyOmniboxInput,
  resolveOmniboxTarget,
  type OmniboxResolveOptions,
} from '@shared/routing/omniboxRouter';

export { resolveOmniboxTarget };

/**
 * Core URL vs. Search Query Resolver.
 * Delegates strictly to the shared 6-step `classifyOmniboxInput` / `resolveOmniboxTarget` parser.
 */
export function resolveQuery(
  rawInput: string,
  providers: SearchEngineProvider[],
  activeEngineId: string,
  extra?: Omit<OmniboxResolveOptions, 'providers' | 'activeEngineId'>
): QueryClassification {
  return classifyOmniboxInput(rawInput, {
    providers,
    activeEngineId,
    ...extra,
  });
}
