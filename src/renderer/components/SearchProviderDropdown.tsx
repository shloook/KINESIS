import React, { useEffect, useRef } from 'react';
import { Check, Settings } from 'lucide-react';
import type { SearchEngineProvider } from '@shared/search';
import { kinesisService } from '@renderer/services/kinesisService';
import { ProviderLineIcon } from './MonoIcons';

interface SearchProviderDropdownProps {
  engines: SearchEngineProvider[];
  activeEngineId: string;
  onClose: () => void;
  onOpenSettings?: () => void;
  align?: 'left' | 'right';
}

export const SearchProviderDropdown: React.FC<SearchProviderDropdownProps> = ({
  engines,
  activeEngineId,
  onClose,
  onOpenSettings,
  align = 'left',
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      className={`search-provider-dropdown kinesis-pop absolute top-[calc(100%+0.5rem)] z-[80] w-[14.75rem] ${
        align === 'right' ? 'right-0' : 'left-0'
      }`}
    >
      <div className="dropdown-header">Search Provider</div>

      <div className="kinesis-scroll max-h-[16.25rem] overflow-y-auto">
        {engines.map((engine) => {
          const active = engine.id === activeEngineId;
          return (
            <button
              key={engine.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                void kinesisService.search.setDefault(engine.id);
                onClose();
              }}
              className={`provider-item text-xs ${active ? 'active' : ''}`}
            >
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <ProviderLineIcon id={engine.id} className="h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0 flex-1 truncate font-medium">{engine.name}</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                <span className="font-mono text-[0.625rem]" style={{ color: 'var(--text-muted)' }}>
                  !{engine.keyword}
                </span>
                {active && <Check className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--k-success-ink)' }} />}
              </span>
            </button>
          );
        })}
      </div>

      {onOpenSettings && (
        <>
          <div className="dropdown-divider" />
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            className="provider-item text-[0.6875rem] font-medium"
            style={{ color: 'var(--text-secondary)' }}
          >
            <span className="flex items-center gap-2">
              <Settings className="h-3 w-3" />
              Manage custom engines…
            </span>
          </button>
        </>
      )}
    </div>
  );
};
