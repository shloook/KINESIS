import React, { useState } from 'react';
import { X } from 'lucide-react';
import { WORKSPACE_COLORS } from '@shared/defaults';
import { WorkspaceIcon } from './WorkspaceRail';
import { GlassButton } from './ui/GlassControls';
import { kinesisService } from '@renderer/services/kinesisService';

const ICONS = ['globe', 'code', 'flask', 'briefcase', 'sparkles', 'layers'];

interface WorkspaceModalProps {
  onClose: () => void;
}

export const WorkspaceModal: React.FC<WorkspaceModalProps> = ({ onClose }) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState(WORKSPACE_COLORS[4]);
  const [icon, setIcon] = useState('briefcase');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const ws = await kinesisService.workspaces.create({
      name: name.trim(),
      description: description.trim(),
      color,
      icon,
    });
    await kinesisService.workspaces.switch(ws.id);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--k-modal-backdrop)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="k-glass-surface k-glass-surface--elevated kinesis-pop w-full max-w-[clamp(24rem,32vw,28rem)] p-5"
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold" style={{ color: 'var(--k-text-primary)' }}>
              New Isolated Workspace
            </h2>
            <p className="text-[11px]" style={{ color: 'var(--k-text-muted)' }}>
              Creates a dedicated cookie jar, cache, and localStorage partition.
            </p>
          </div>
          <GlassButton size="sm" onClick={onClose} className="!h-7 !w-7 !p-0" aria-label="Close">
            <X className="h-4 w-4" />
          </GlassButton>
        </div>

        <div className="space-y-3.5">
          <div>
            <label className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--k-text-secondary)' }}>
              Workspace Name
            </label>
            <input
              type="text"
              autoFocus
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Client Staging, Banking, Social"
              className="k-glass-input w-full px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--k-text-secondary)' }}>
              Description
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional note for this isolated context"
              className="k-glass-input w-full px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-[11px] font-medium" style={{ color: 'var(--k-text-secondary)' }}>
              Accent Color
            </label>
            <div className="flex items-center gap-2">
              {WORKSPACE_COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className="h-6 w-6 rounded-full transition-transform"
                  style={{
                    backgroundColor: c,
                    transform: color === c ? 'scale(1.18)' : 'scale(1)',
                    outline: color === c ? `2px solid ${c}` : 'none',
                    outlineOffset: color === c ? '2px' : '0px',
                  }}
                />
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-[11px] font-medium" style={{ color: 'var(--k-text-secondary)' }}>
              Icon
            </label>
            <div className="flex items-center gap-2">
              {ICONS.map((ic) => (
                <GlassButton
                  key={ic}
                  size="sm"
                  variant={icon === ic ? 'primary' : 'secondary'}
                  onClick={() => setIcon(ic)}
                  className="!h-8 !w-8 !p-0"
                >
                  <WorkspaceIcon icon={ic} className="h-4 w-4" />
                </GlassButton>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <GlassButton size="sm" onClick={onClose}>
            Cancel
          </GlassButton>
          <GlassButton type="submit" variant="primary" size="sm">
            Create Workspace
          </GlassButton>
        </div>
      </form>
    </div>
  );
};
