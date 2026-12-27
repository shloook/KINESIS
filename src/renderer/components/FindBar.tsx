import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import type { FindInPageState } from '@shared/types';

interface FindBarProps {
  findState: FindInPageState;
  onFind: (query: string, options?: { forward?: boolean; findNext?: boolean }) => void;
  onClose: () => void;
}

export const FindBar: React.FC<FindBarProps> = ({ findState, onFind, onClose }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState(findState.query);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const handleChange = (val: string) => {
    setQuery(val);
    onFind(val, { forward: true, findNext: false });
  };

  return (
    <div className="k-glass-surface k-glass-surface--elevated kinesis-pop absolute top-3 right-4 z-50 flex items-center gap-1.5 px-2.5 py-1.5">
      <input
        ref={inputRef}
        type="text"
        value={query}
        placeholder="Find in page…"
        onChange={(e) => handleChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onFind(query, { forward: !e.shiftKey, findNext: true });
          } else if (e.key === 'Escape') {
            onClose();
          }
        }}
        className="w-44 bg-transparent text-xs outline-none"
        style={{ color: 'var(--k-text-primary)' }}
      />
      {query && (
        <span className="font-mono text-[10px]" style={{ color: 'var(--k-text-muted)' }}>
          {findState.matches > 0 ? `${findState.activeMatchOrdinal}/${findState.matches}` : '0/0'}
        </span>
      )}
      <button
        type="button"
        onClick={() => onFind(query, { forward: false, findNext: true })}
        className="rounded-full p-0.5 hover:bg-[var(--bg-surface-hover)]"
        style={{ color: 'var(--text-secondary)' }}
      >
        <ChevronUp className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => onFind(query, { forward: true, findNext: true })}
        className="rounded-full p-0.5 hover:bg-[var(--bg-surface-hover)]"
        style={{ color: 'var(--text-secondary)' }}
      >
        <ChevronDown className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={onClose}
        className="rounded-full p-0.5 hover:bg-[var(--bg-surface-hover)]"
        style={{ color: 'var(--text-secondary)' }}
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
