import { useCallback, useMemo } from 'react';
import {
  BUILTIN_SEARCH_ENGINES,
  findProviderById,
  findProviderByKeyword,
  type CustomSearchEngineInput,
  type SearchEngineProvider,
} from '@shared/search';
import { kinesisService } from '@renderer/services/kinesisService';

export function useSearchEngines(
  searchEngines: SearchEngineProvider[] | undefined,
  defaultEngineId: string | undefined
) {
  const engines = useMemo(
    () => (searchEngines && searchEngines.length > 0 ? searchEngines : BUILTIN_SEARCH_ENGINES),
    [searchEngines]
  );

  const activeEngine = useMemo(
    () => findProviderById(engines, defaultEngineId),
    [engines, defaultEngineId]
  );

  const setDefault = useCallback((id: string) => kinesisService.search.setDefault(id), []);
  const addCustom = useCallback(
    (input: CustomSearchEngineInput) => kinesisService.search.addCustom(input),
    []
  );
  const updateCustom = useCallback(
    (id: string, input: CustomSearchEngineInput) => kinesisService.search.updateCustom(id, input),
    []
  );
  const deleteCustom = useCallback((id: string) => kinesisService.search.deleteCustom(id), []);
  const matchKeyword = useCallback(
    (keyword: string) => findProviderByKeyword(engines, keyword),
    [engines]
  );

  return {
    engines,
    activeEngine,
    setDefault,
    addCustom,
    updateCustom,
    deleteCustom,
    matchKeyword,
  };
}
