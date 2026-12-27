import React, { useCallback, useEffect, useState } from 'react';
import {
  KeyRound,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserCheck,
  Zap,
} from 'lucide-react';
import type { AutofillProfile, AutofillProfileInput } from '@shared/features';
import { kinesisService } from '@renderer/services/kinesisService';

const EMPTY_PROFILE: AutofillProfileInput = {
  label: 'Primary Profile',
  fullName: '',
  firstName: '',
  lastName: '',
  email: '',
  phone: '',
  company: '',
  address: '',
  city: '',
  state: '',
  postalCode: '',
  country: '',
  username: '',
  website: '',
};

const FIELD_DEFS: Array<{ key: keyof AutofillProfileInput; label: string; placeholder: string }> = [
  { key: 'label', label: 'Profile Label', placeholder: 'Work / Personal' },
  { key: 'fullName', label: 'Full Name', placeholder: 'Ada Lovelace' },
  { key: 'firstName', label: 'First Name', placeholder: 'Ada' },
  { key: 'lastName', label: 'Last Name', placeholder: 'Lovelace' },
  { key: 'email', label: 'Email', placeholder: 'ada@example.org' },
  { key: 'phone', label: 'Phone', placeholder: '+1 555 0100' },
  { key: 'company', label: 'Company', placeholder: 'Analytical Engine Labs' },
  { key: 'username', label: 'Username', placeholder: 'adal' },
  { key: 'website', label: 'Website', placeholder: 'https://example.org' },
  { key: 'address', label: 'Street Address', placeholder: '101 Binary Way' },
  { key: 'city', label: 'City', placeholder: 'London' },
  { key: 'state', label: 'State / Region', placeholder: 'Greater London' },
  { key: 'postalCode', label: 'Postal Code', placeholder: 'SW1A 1AA' },
  { key: 'country', label: 'Country', placeholder: 'United Kingdom' },
];

export const AutofillView: React.FC = () => {
  const [profiles, setProfiles] = useState<AutofillProfile[]>([]);
  const [keyBackend, setKeyBackend] = useState('');
  const [canUndo, setCanUndo] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<AutofillProfileInput>(EMPTY_PROFILE);
  const [showForm, setShowForm] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const [list, backend, undoAvail] = await Promise.all([
      kinesisService.autofill.listProfiles(),
      kinesisService.autofill.getKeyBackend(),
      kinesisService.autofill.canUndo(),
    ]);
    setProfiles(list);
    setKeyBackend(backend);
    setCanUndo(undoAvail);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const list = await kinesisService.autofill.saveProfile({ ...form, id: editingId ?? undefined });
    setProfiles(list);
    setShowForm(false);
    setEditingId(null);
    setForm(EMPTY_PROFILE);
  };

  return (
    <div
      className="kinesis-scroll h-full w-full overflow-y-auto px-8 py-8"
      style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
    >
      <div className="mx-auto max-w-[clamp(44rem,70vw,64rem)] space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-5" style={{ borderColor: 'var(--border-subtle)' }}>
          <div>
            <h1 className="font-serif-editorial flex items-center gap-2 text-2xl font-normal tracking-tight" style={{ color: 'var(--text-primary)' }}>
              <UserCheck className="h-5 w-5" style={{ color: 'var(--sage)' }} />
              Local Smart Form Autofill
            </h1>
            <p className="mt-1 flex items-center gap-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
              <ShieldCheck className="h-3.5 w-3.5" style={{ color: 'var(--sage)' }} />
              AES-256-GCM encrypted ({keyBackend || 'OS Keychain'}) · heuristic matching · zero cloud sync
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!canUndo}
              onClick={async () => {
                const res = await kinesisService.autofill.undoLastFill();
                setCanUndo(res.canUndo);
                setStatusMsg(res.message);
              }}
              className="k-btn px-3 py-1.5 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Undo Last Fill
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setForm(EMPTY_PROFILE);
                setShowForm(true);
              }}
              className="k-btn k-btn-primary px-3.5 py-1.5 text-xs"
            >
              <Plus className="h-3.5 w-3.5" />
              New Profile
            </button>
          </div>
        </div>

        {statusMsg && (
          <div className="rounded-[var(--radius-card)] border px-4 py-2.5 font-mono text-xs" style={{ borderColor: 'var(--sage-border)', backgroundColor: 'var(--sage-tint)', color: 'var(--text-primary)' }}>
            {statusMsg}
          </div>
        )}

        {showForm && (
          <form onSubmit={handleSave} className="kinesis-card kinesis-pop rounded-[var(--radius-panel)] p-6">
            <h2 className="mb-3 text-xs font-semibold tracking-wider uppercase" style={{ color: 'var(--text-primary)' }}>
              {editingId ? 'Edit Encrypted Profile' : 'Create Encrypted Profile'}
            </h2>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {FIELD_DEFS.map((f) => (
                <div key={f.key}>
                  <label className="mb-1 block text-[0.65625rem] font-medium" style={{ color: 'var(--text-muted)' }}>{f.label}</label>
                  <input
                    type="text"
                    value={form[f.key]}
                    placeholder={f.placeholder}
                    onChange={(e) => setForm((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    className="k-glass-input w-full px-2.5 py-1.5 text-xs"
                  />
                </div>
              ))}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setShowForm(false)} className="k-btn px-3 py-1.5 text-xs">
                Cancel
              </button>
              <button type="submit" className="k-btn k-btn-primary px-4 py-1.5 text-xs">
                Encrypt & Save
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {profiles.map((p) => (
            <div key={p.id} className="kinesis-card flex flex-col justify-between rounded-[var(--radius-card)] p-4">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="flex h-7 w-7 items-center justify-center">
                      <KeyRound className="h-4.5 w-4.5" style={{ color: 'var(--sage)' }} />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>{p.label}</h3>
                      <p className="font-mono text-[0.625rem]" style={{ color: 'var(--text-muted)' }}>{p.email || p.fullName || 'Local profile'}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const next = await kinesisService.autofill.deleteProfile(p.id);
                      setProfiles(next);
                    }}
                    className="k-btn h-7 w-7 !p-0"
                    title="Delete Profile"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="mt-3 grid grid-cols-2 gap-1.5 font-mono text-[0.625rem]" style={{ color: 'var(--text-muted)' }}>
                  {p.fullName && <div className="truncate">Name: <span style={{ color: 'var(--text-primary)' }}>{p.fullName}</span></div>}
                  {p.phone && <div className="truncate">Phone: <span style={{ color: 'var(--text-primary)' }}>{p.phone}</span></div>}
                  {p.company && <div className="truncate">Org: <span style={{ color: 'var(--text-primary)' }}>{p.company}</span></div>}
                  {p.city && <div className="truncate">City: <span style={{ color: 'var(--text-primary)' }}>{p.city}</span></div>}
                </div>
              </div>

              <div className="mt-4 flex items-center gap-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await kinesisService.autofill.fillActivePage(p.id);
                    setCanUndo(res.canUndo);
                    setStatusMsg(res.message);
                  }}
                  className="k-btn k-btn-primary flex-1 py-1.5 text-[11px]"
                >
                  <Zap className="h-3 w-3" />
                  One-Click Fill Active Tab
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(p.id);
                    setForm({
                      label: p.label,
                      fullName: p.fullName,
                      firstName: p.firstName,
                      lastName: p.lastName,
                      email: p.email,
                      phone: p.phone,
                      company: p.company,
                      address: p.address,
                      city: p.city,
                      state: p.state,
                      postalCode: p.postalCode,
                      country: p.country,
                      username: p.username,
                      website: p.website,
                    });
                    setShowForm(true);
                  }}
                  className="k-btn px-3 py-1.5 text-[11px]"
                >
                  Edit
                </button>
              </div>
            </div>
          ))}
          {profiles.length === 0 && !showForm && (
            <div className="col-span-full rounded-[var(--radius-panel)] border border-dashed py-14 text-center" style={{ borderColor: 'var(--border-strong)' }}>
              <UserCheck className="mx-auto mb-2 h-7 w-7" style={{ color: 'var(--text-muted)' }} />
              <p className="font-serif-editorial text-sm font-medium" style={{ color: 'var(--text-primary)' }}>No encrypted autofill profiles stored</p>
              <p className="mt-1 text-[0.6875rem]" style={{ color: 'var(--text-muted)' }}>
                Create a profile to complete web forms with heuristic field matching and single-undo history.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
