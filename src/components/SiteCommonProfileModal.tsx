import React, { useMemo, useState } from 'react';
import { Plus, Save, Trash2, Users, X, Zap } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import {
  formatBDNumber,
  getSiteSubstationTotalKva,
  parseSiteCommonProfile,
} from '../lib/solarCalculations';
import type {
  ProjectSite,
  SiteCommonProfile,
  SiteGeneratorEntry,
  SiteSubstationEntry,
  SolarContactPerson,
} from '../types/office';

interface SiteCommonProfileModalProps {
  projectId: number;
  site: ProjectSite;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const uid = (prefix: string) =>
  `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

export const SiteCommonProfileModal: React.FC<SiteCommonProfileModalProps> = ({
  projectId,
  site,
  onClose,
  onSaved,
}) => {
  const [profile, setProfile] = useState<SiteCommonProfile>(() => {
    const p = parseSiteCommonProfile(site.site_common_profile_json, site);
    if (p.contacts.length === 0) {
      p.contacts = [{ id: uid('cnt'), name: '', designation: '', mobile: '', role: 'Primary Contact' }];
    }
    return p;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const totalSubKva = useMemo(() => getSiteSubstationTotalKva(profile), [profile]);

  const addContact = () => {
    setProfile((prev) => ({
      ...prev,
      contacts: [...prev.contacts, { id: uid('cnt'), name: '', designation: '', mobile: '', role: 'Site Contact' }],
    }));
  };

  const updateContact = (idx: number, patch: Partial<SolarContactPerson>) => {
    setProfile((prev) => ({
      ...prev,
      contacts: prev.contacts.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
    }));
  };

  const removeContact = (idx: number) => {
    setProfile((prev) => ({
      ...prev,
      contacts: prev.contacts.length > 1 ? prev.contacts.filter((_, i) => i !== idx) : prev.contacts,
    }));
  };

  const addSubstation = () => {
    setProfile((prev) => ({
      ...prev,
      substations: [
        ...prev.substations,
        {
          id: uid('sub'),
          label: `Substation ${prev.substations.length + 1}`,
          kva: '',
          voltage_ratio: '11/0.4 kV',
          location_note: '',
        },
      ],
    }));
  };

  const updateSubstation = (idx: number, patch: Partial<SiteSubstationEntry>) => {
    setProfile((prev) => ({
      ...prev,
      substations: prev.substations.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    }));
  };

  const removeSubstation = (idx: number) => {
    setProfile((prev) => ({
      ...prev,
      substations: prev.substations.filter((_, i) => i !== idx),
    }));
  };

  const addGenerator = () => {
    setProfile((prev) => ({
      ...prev,
      generators: [
        ...prev.generators,
        {
          id: uid('gen'),
          label: `Generator ${prev.generators.length + 1}`,
          kva: '',
          ats_available: 'Yes',
          location_note: '',
        },
      ],
    }));
  };

  const updateGenerator = (idx: number, patch: Partial<SiteGeneratorEntry>) => {
    setProfile((prev) => ({
      ...prev,
      generators: prev.generators.map((g, i) => (i === idx ? { ...g, ...patch } : g)),
    }));
  };

  const removeGenerator = (idx: number) => {
    setProfile((prev) => ({
      ...prev,
      generators: prev.generators.filter((_, i) => i !== idx),
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const cleaned: SiteCommonProfile = {
        ...profile,
        contacts: profile.contacts.filter((c) => c.name.trim() || c.mobile.trim()),
        substations: profile.substations.filter((s) => s.label.trim() || s.kva.trim()),
        generators: profile.generators.filter((g) => g.label.trim() || g.kva.trim()),
      };
      await apiRequest(`/api/projects/${projectId}/sites/${site.id}`, {
        method: 'PUT',
        body: { site_common_profile: cleaned },
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save site profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeModalBackdrop
      open
      onClose={onClose}
      disabled={saving}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
    >
      <form
        onSubmit={handleSave}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <Zap className="h-4 w-4 text-emerald-700" />
              Site Common &amp; Power Profile — {site.site_name}
            </h2>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Set once per site: auto-fills into every new Building Survey Report (Survey Date &amp; building-specific overrides remain editable).
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            title="Close (Esc)"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5 text-xs">
          {/* Summary Bar */}
          <div className="grid grid-cols-3 gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
            <div>
              <div className="text-[10px] font-medium text-emerald-800">Substations / Transformers</div>
              <div className="font-mono-tabular text-sm font-bold text-slate-900">
                {profile.substations.length} unit(s) · {formatBDNumber(totalSubKva, 0)} kVA
              </div>
            </div>
            <div>
              <div className="text-[10px] font-medium text-emerald-800">Shared Generators</div>
              <div className="font-mono-tabular text-sm font-bold text-slate-900">
                {profile.generators.length} unit(s)
              </div>
            </div>
            <div>
              <div className="text-[10px] font-medium text-emerald-800">Merged Sanctioned Load</div>
              <div className="font-mono-tabular text-sm font-bold text-emerald-900">
                {profile.merged_sanctioned_load_kw ? `${profile.merged_sanctioned_load_kw} kW` : 'Not set'}
              </div>
            </div>
          </div>

          {/* 1. Common Site Info & Merged Electrical Defaults */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-slate-900">1. Common Site &amp; Grid Defaults</div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <label className="mb-0.5 block text-[10px] text-slate-600">Default Survey Date</label>
                <input
                  type="date"
                  value={profile.default_survey_date}
                  onChange={(e) => setProfile({ ...profile, default_survey_date: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] text-slate-600">Utility Company</label>
                <input
                  type="text"
                  list="bd-utilities"
                  value={profile.utility}
                  onChange={(e) => setProfile({ ...profile, utility: e.target.value })}
                  placeholder="DPDC / DESCO / BPDB / BREB"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
                <datalist id="bd-utilities">
                  {['DPDC', 'DESCO', 'BPDB', 'BREB (PBS)', 'WZPDCL', 'NESCO'].map((u) => (
                    <option key={u} value={u} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] font-semibold text-emerald-800">
                  Total Merged Sanctioned Load (kW)
                </label>
                <input
                  type="text"
                  value={profile.merged_sanctioned_load_kw}
                  onChange={(e) => setProfile({ ...profile, merged_sanctioned_load_kw: e.target.value })}
                  placeholder="e.g., 500"
                  className="w-full rounded-lg border border-emerald-400 bg-emerald-50/40 px-2.5 py-1.5 font-mono-tabular font-semibold"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] text-slate-600">Tariff Category</label>
                <input
                  type="text"
                  value={profile.tariff_category}
                  onChange={(e) => setProfile({ ...profile, tariff_category: e.target.value })}
                  placeholder="e.g., LT-D1 / MT-2 / HT-1"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="mb-0.5 block text-[10px] text-slate-600">Avg Monthly Consumption (kWh)</label>
                <input
                  type="text"
                  value={profile.avg_monthly_kwh}
                  onChange={(e) => setProfile({ ...profile, avg_monthly_kwh: e.target.value })}
                  placeholder="e.g., 45000"
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono-tabular"
                />
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <div>
                  <label className="mb-0.5 block text-[10px] text-slate-600">Phase</label>
                  <select
                    value={profile.phase}
                    onChange={(e) => setProfile({ ...profile, phase: e.target.value as '1-phase' | '3-phase' | '' })}
                    className="w-full rounded-lg border border-slate-300 px-1.5 py-1.5"
                  >
                    <option value="3-phase">3-ph</option>
                    <option value="1-phase">1-ph</option>
                  </select>
                </div>
                <div>
                  <label className="mb-0.5 block text-[10px] text-slate-600">PF</label>
                  <input
                    type="text"
                    value={profile.pf}
                    onChange={(e) => setProfile({ ...profile, pf: e.target.value })}
                    placeholder="0.95"
                    className="w-full rounded-lg border border-slate-300 px-1.5 py-1.5 font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[10px] text-slate-600">Earthing</label>
                  <select
                    value={profile.earthing}
                    onChange={(e) => setProfile({ ...profile, earthing: e.target.value as 'Yes' | 'No' | '' })}
                    className="w-full rounded-lg border border-slate-300 px-1.5 py-1.5"
                  >
                    <option value="">—</option>
                    <option value="Yes">Yes</option>
                    <option value="No">No</option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          {/* 2. Multiple Contact Persons */}
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-semibold text-slate-900">
                <Users className="h-3.5 w-3.5 text-blue-700" />
                2. Contact Persons ({profile.contacts.length})
              </span>
              <button
                type="button"
                onClick={addContact}
                className="inline-flex items-center gap-1 rounded border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-50"
              >
                <Plus className="h-3.5 w-3.5" /> Add Contact
              </button>
            </div>
            {profile.contacts.map((c, idx) => (
              <div key={c.id || idx} className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center">
                <input
                  type="text"
                  value={c.name}
                  onChange={(e) => updateContact(idx, { name: e.target.value })}
                  placeholder="Name"
                  className="sm:col-span-4 rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
                <input
                  type="text"
                  value={c.designation || ''}
                  onChange={(e) => updateContact(idx, { designation: e.target.value })}
                  placeholder="Designation"
                  className="sm:col-span-3 rounded border border-slate-300 bg-white px-2.5 py-1.5"
                />
                <input
                  type="text"
                  value={c.mobile}
                  onChange={(e) => updateContact(idx, { mobile: e.target.value })}
                  placeholder="Mobile No"
                  className="sm:col-span-4 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular"
                />
                <div className="sm:col-span-1 flex justify-end">
                  {profile.contacts.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeContact(idx)}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* 3. Multiple Substations / Transformers */}
          <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/40 p-3.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">
                3. Substations / Transformers ({profile.substations.length})
              </span>
              <button
                type="button"
                onClick={addSubstation}
                className="inline-flex items-center gap-1 rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-50"
              >
                <Plus className="h-3.5 w-3.5" /> Add Substation
              </button>
            </div>
            {profile.substations.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                No substation added yet. Example: Substation 1 (650 kVA), Substation 2 (1000 kVA).
              </p>
            ) : (
              profile.substations.map((s, idx) => (
                <div key={s.id} className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center">
                  <input
                    type="text"
                    value={s.label}
                    onChange={(e) => updateSubstation(idx, { label: e.target.value })}
                    placeholder="Substation 1"
                    className="sm:col-span-3 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium"
                  />
                  <input
                    type="text"
                    value={s.kva}
                    onChange={(e) => updateSubstation(idx, { kva: e.target.value })}
                    placeholder="kVA (e.g., 650)"
                    className="sm:col-span-2 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular"
                  />
                  <input
                    type="text"
                    value={s.voltage_ratio}
                    onChange={(e) => updateSubstation(idx, { voltage_ratio: e.target.value })}
                    placeholder="11/0.4 kV"
                    className="sm:col-span-2 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular"
                  />
                  <input
                    type="text"
                    value={s.location_note || ''}
                    onChange={(e) => updateSubstation(idx, { location_note: e.target.value })}
                    placeholder="Location / Feeder note"
                    className="sm:col-span-4 rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => removeSubstation(idx)}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* 4. Multiple Shared Generators */}
          <div className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/30 p-3.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">
                4. Shared Generators ({profile.generators.length})
              </span>
              <button
                type="button"
                onClick={addGenerator}
                className="inline-flex items-center gap-1 rounded border border-indigo-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-indigo-800 hover:bg-indigo-50"
              >
                <Plus className="h-3.5 w-3.5" /> Add Generator
              </button>
            </div>
            {profile.generators.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                No generator added yet. One generator can be ticked across 3–4 buildings inside each Building Survey Form.
              </p>
            ) : (
              profile.generators.map((g, idx) => (
                <div key={g.id} className="grid grid-cols-1 gap-2 sm:grid-cols-12 items-center">
                  <input
                    type="text"
                    value={g.label}
                    onChange={(e) => updateGenerator(idx, { label: e.target.value })}
                    placeholder="Generator 1"
                    className="sm:col-span-3 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium"
                  />
                  <input
                    type="text"
                    value={g.kva}
                    onChange={(e) => updateGenerator(idx, { kva: e.target.value })}
                    placeholder="kVA (e.g., 250)"
                    className="sm:col-span-2 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono-tabular"
                  />
                  <select
                    value={g.ats_available}
                    onChange={(e) => updateGenerator(idx, { ats_available: e.target.value as 'Yes' | 'No' | '' })}
                    className="sm:col-span-2 rounded border border-slate-300 bg-white px-2 py-1.5"
                  >
                    <option value="">ATS?</option>
                    <option value="Yes">ATS: Yes</option>
                    <option value="No">ATS: No</option>
                  </select>
                  <input
                    type="text"
                    value={g.location_note || ''}
                    onChange={(e) => updateGenerator(idx, { location_note: e.target.value })}
                    placeholder="Connected zone / note"
                    className="sm:col-span-4 rounded border border-slate-300 bg-white px-2.5 py-1.5"
                  />
                  <div className="sm:col-span-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => removeGenerator(idx)}
                      className="p-1 text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Site Profile'}
          </button>
        </div>
      </form>
    </SafeModalBackdrop>
  );
};
