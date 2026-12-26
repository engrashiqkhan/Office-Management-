import React, { useState } from 'react';
import { CheckCircle2, Lock, Pencil, Plus, Printer, Trash2, Unlock, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import { todayYmd } from '../lib/dateUtils';
import { formatBDNumber, type SolarSiteComputed } from '../lib/solarCalculations';
import type { SolarMaintenanceLog, SolarProgressStage, SolarStageStatus, SolarType } from '../types/office';

interface SolarSiteProgressDrawerProps {
  projectId: number;
  projectTitle: string;
  solarType?: SolarType;
  siteData: SolarSiteComputed;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const uid = () => `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

function escHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function printSolarSiteFormA4(projectTitle: string, siteData: SolarSiteComputed): void {
  const {
    site,
    division,
    contacts,
    buildings,
    stages,
    maintenanceLogs,
    effectiveDcKwp,
    effectiveAcKw,
    capacitySource,
    acOverrideNote,
    totalPanels,
    mergedGps,
    roofTypeSummary,
    effectiveAssumptions,
    hasCustomPanel,
    feasibleCount,
    opexFeasibleCount,
    notFeasibleCount,
    conditionalCount,
    siteFeasibilityLabel,
    notFeasibleReasonsSummary,
  } = siteData;

  const acTag = capacitySource === 'manual_override' ? 'Inverter' : 'Auto';
  const siteContactText = contacts
    .map((c) => [c.name, c.designation ? `(${c.designation})` : '', c.mobile].filter(Boolean).join(' '))
    .filter(Boolean)
    .join(' | ');

  const stageHtml = stages
    .map((st, idx) => {
      const tick = (target: SolarStageStatus) => (st.status === target ? '&#9745;' : '&#9744;');
      const extra =
        st.key === 'physical_inspection'
          ? `<div style="margin-top:4px;font-size:9.5px">DC Capacity: <strong>${escHtml(formatBDNumber(effectiveDcKwp, 2))} kWp</strong> (Auto) &nbsp;&middot;&nbsp; AC Capacity: <strong>${escHtml(formatBDNumber(effectiveAcKw, 0))} kW</strong> (${acTag})${acOverrideNote ? ` — ${escHtml(acOverrideNote)}` : ''}</div>`
          : '';
      return `<tr>
        <td style="text-align:center;font-weight:bold">${idx + 1}</td>
        <td><strong>${escHtml(st.label)}</strong>${extra}</td>
        <td style="font-size:10px">
          ${tick('In Progress')} In Progress<br/>
          ${tick('Submitted / Review')} Submitted / Review<br/>
          ${tick('Completed & Approved')} Completed &amp; Approved
        </td>
        <td style="text-align:center">${escHtml(st.start_date || '/ /')}</td>
        <td style="text-align:center">${escHtml(st.completion_date || '/ /')}</td>
        <td>${escHtml([st.responsible_name, st.responsible_mobile].filter(Boolean).join(' / '))}</td>
        <td style="text-align:center;font-size:13px">${st.doc_attached ? '&#9745;' : '&#9744;'}</td>
      </tr>`;
    })
    .join('');

  const minRows = Math.max(8, maintenanceLogs.length);
  const maintHtml = Array.from({ length: minRows })
    .map((_, i) => {
      const lg = maintenanceLogs[i];
      return `<tr>
        <td style="text-align:center;height:24px">${i + 1}</td>
        <td>${escHtml(lg?.date || '')}</td>
        <td style="text-align:center">${escHtml(lg?.type || '')}</td>
        <td>${escHtml(lg?.work_done || '')}</td>
        <td>${escHtml(lg?.parts_action || '')}</td>
        <td>${escHtml(lg?.done_by || '')}</td>
      </tr>`;
    })
    .join('');

  const html = `<!doctype html>
  <html><head><meta charset="utf-8"><title>${escHtml(site.site_name)} - Site Progress Sheet</title>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 10.5px; color: #111; margin: 0; }
    h1 { font-size: 20px; margin: 4px 0 4px; }
    .meta { display: flex; justify-content: space-between; font-size: 9px; color: #475569; text-transform: uppercase; letter-spacing: 0.04em; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; }
    th, td { border: 1px solid #334155; padding: 5px 6px; vertical-align: middle; font-size: 10px; }
    th { background: #f1f5f9; text-align: left; }
    .summary { display: grid; grid-template-columns: 1fr 1fr 1fr; border: 1px solid #334155; margin: 8px 0; }
    .summary div { padding: 5px 8px; border-right: 1px solid #334155; }
    .summary div:last-child { border-right: none; }
    .sec { font-size: 11.5px; font-weight: bold; margin: 11px 0 2px; display: flex; justify-content: space-between; }
    .reason { border: 1px solid #334155; border-top: none; background: #fafaf7; padding: 5px 7px; font-size: 9.5px; }
    .footer { margin-top: 10px; font-size: 9px; color: #475569; display: flex; justify-content: space-between; border-top: 1px solid #cbd5e1; padding-top: 5px; }
  </style></head>
  <body>
    <div class="meta">
      <span>${escHtml(projectTitle)} &middot; SOLAR PV SITE PROGRESS &amp; MAINTENANCE RECORD</span>
      <span>SITE CODE: ${escHtml(site.site_code)}</span>
    </div>
    <h1>${escHtml(site.site_name)}</h1>
    ${siteContactText ? `<div style="font-size:9.5px;color:#334155;margin:0 0 6px"><strong>Site Contact(s):</strong> ${escHtml(siteContactText)}</div>` : ''}
    <div class="summary">
      <div><small style="color:#64748b">DIVISION</small><br/><strong>${escHtml(division)}</strong></div>
      <div><small style="color:#64748b">DC CAPACITY (AUTO FROM SURVEY)</small><br/><strong>${escHtml(formatBDNumber(effectiveDcKwp, 2))} kWp (${escHtml(formatBDNumber(totalPanels))} pcs)</strong></div>
      <div><small style="color:#64748b">AC CAPACITY (${acTag.toUpperCase()})</small><br/><strong>${escHtml(formatBDNumber(effectiveAcKw, 0))} kW</strong>${acOverrideNote ? `<br/><small style="color:#475569">${escHtml(acOverrideNote)}</small>` : ''}</div>
    </div>

    <div class="sec"><span>Site Combined Building Summary</span><span style="font-size:9px;font-weight:normal">No individual building names (project summary)</span></div>
    <table>
      <thead><tr><th>Total Bldgs</th><th>OPEX / Feasible</th><th>CAPEX Suggested</th><th>Tin-Shed (Cond.)</th><th>Site Panel Model</th><th>GPS / Roof Mix</th></tr></thead>
      <tbody>
        <tr>
          <td><strong>${buildings.length}</strong></td>
          <td><strong>${feasibleCount}</strong> (OPEX ${opexFeasibleCount})</td>
          <td style="color:${notFeasibleCount > 0 ? '#92400e' : '#111'}"><strong>${notFeasibleCount}</strong></td>
          <td><strong>${conditionalCount}</strong></td>
          <td>${escHtml(`${effectiveAssumptions.panel_watt}W${hasCustomPanel ? ' (Site)' : ''}`)}</td>
          <td>${escHtml(`${mergedGps || '-'} / ${roofTypeSummary}`)}</td>
        </tr>
      </tbody>
    </table>
    <div class="reason"><strong>FEASIBILITY &amp; CAPEX TECHNICAL NOTES:</strong> ${escHtml(siteFeasibilityLabel)} &nbsp;|&nbsp; ${escHtml(notFeasibleReasonsSummary)}</div>

    <div class="sec"><span>Project Progress Tracker</span><span style="font-size:9px;font-weight:normal">Stage 1 &amp; DC auto-synced from survey reports</span></div>
    <table>
      <thead><tr><th style="width:26px">SI</th><th>Stage / Activity</th><th style="width:130px">Status</th><th style="width:68px">Start Date</th><th style="width:68px">Completion</th><th>Responsible Person</th><th style="width:36px">Doc</th></tr></thead>
      <tbody>${stageHtml}</tbody>
    </table>

    <div class="sec"><span>Maintenance History Log</span><span style="font-size:9px;font-weight:normal">P = Preventive &middot; C = Corrective &middot; I = Inspection</span></div>
    <table>
      <thead><tr><th style="width:24px">SI</th><th style="width:68px">Date</th><th style="width:38px">Type</th><th>Work Done / Issue Found</th><th>Parts Used / Action Taken</th><th style="width:90px">Done By</th></tr></thead>
      <tbody>${maintHtml}</tbody>
    </table>

    <div class="footer">
      <span>Site Progress &amp; Maintenance Record &middot; Attach supporting documents behind this sheet</span>
      <span><strong>Office Management</strong></span>
    </div>
  </body></html>`;

  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const win = iframe.contentWindow;
  if (!win) {
    document.body.removeChild(iframe);
    return;
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } finally {
      setTimeout(() => {
        if (document.body.contains(iframe)) document.body.removeChild(iframe);
      }, 1500);
    }
  }, 250);
}

export const SolarSiteProgressDrawer: React.FC<SolarSiteProgressDrawerProps> = ({
  projectId,
  projectTitle,
  solarType,
  siteData,
  onClose,
  onSaved,
}) => {
  const stUpper = String(solarType || '').trim().toUpperCase();
  const isCapexProject = stUpper === 'CAPEX';
  const isBothProject = stUpper === 'BOTH';
  const [stages, setStages] = useState<SolarProgressStage[]>(() =>
    siteData.stages.map((s) => ({ ...s }))
  );
  // DC is ALWAYS auto from survey reports; AC is auto by default, password-protected override for inverter sizing!
  const [acOverrideEnabled, setAcOverrideEnabled] = useState<boolean>(
    siteData.capacitySource === 'manual_override'
  );
  const [verifiedAc, setVerifiedAc] = useState(
    siteData.capacitySource === 'manual_override' && siteData.progress?.verified_ac_kw != null
      ? String(siteData.progress.verified_ac_kw)
      : String(siteData.acKw)
  );
  const [acNote, setAcNote] = useState(siteData.acOverrideNote || '');
  const [acPasswordPromptOpen, setAcPasswordPromptOpen] = useState(false);
  const [acPasswordInput, setAcPasswordInput] = useState('');
  const [acVerifiedPassword, setAcVerifiedPassword] = useState('');
  const [acPwError, setAcPwError] = useState('');
  const [verifyingAcPw, setVerifyingAcPw] = useState(false);
  const [logs, setLogs] = useState<SolarMaintenanceLog[]>(() =>
    siteData.maintenanceLogs.map((l) => ({ ...l }))
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [ppaOverrideOpen, setPpaOverrideOpen] = useState(false);
  const [ppaOverridePw, setPpaOverridePw] = useState('');

  // Master Password protection for adding/renaming site stages (no deletion)
  const [stageStructureUnlockedPw, setStageStructureUnlockedPw] = useState('');
  const [stagePwPromptOpen, setStagePwPromptOpen] = useState(false);
  const [stagePwInput, setStagePwInput] = useState('');
  const [stagePwError, setStagePwError] = useState('');
  const [verifyingStagePw, setVerifyingStagePw] = useState(false);
  const [pendingStageEdit, setPendingStageEdit] = useState<
    | { mode: 'add_before' | 'add_after' | 'rename'; index: number; label: string }
    | null
  >(null);

  const stageSig = (arr: SolarProgressStage[]) => JSON.stringify(arr.map((s) => [s.key, s.label.trim()]));
  const initialStageSig = stageSig(siteData.stages);

  const displayDc = siteData.dcKwp;
  const displayAc = acOverrideEnabled ? Math.round(Number(verifiedAc) || 0) : siteData.acKw;

  const updateStage = (key: SolarProgressStage['key'], patch: Partial<SolarProgressStage>) => {
    setStages((prev) => prev.map((st) => (st.key === key ? { ...st, ...patch } : st)));
  };

  const handleVerifyStagePw = async () => {
    if (!stagePwInput.trim()) {
      setStagePwError('Enter Master Password.');
      return;
    }
    setVerifyingStagePw(true);
    setStagePwError('');
    try {
      await apiRequest('/api/auth/verify', {
        method: 'POST',
        body: { password: stagePwInput },
      });
      setStageStructureUnlockedPw(stagePwInput);
      setStagePwPromptOpen(false);
      setStagePwInput('');
    } catch (err) {
      setStagePwError(err instanceof Error ? err.message : 'Incorrect Master Password.');
    } finally {
      setVerifyingStagePw(false);
    }
  };

  const openStageAction = (mode: 'add_before' | 'add_after' | 'rename', index: number) => {
    if (!stageStructureUnlockedPw) {
      setStagePwPromptOpen(true);
      setStagePwError('');
      setError('Unlock with Master Password first to add or rename stages.');
      return;
    }
    setError('');
    setPendingStageEdit({
      mode,
      index,
      label: mode === 'rename' ? stages[index]?.label || '' : '',
    });
  };

  const applyPendingStageEdit = () => {
    if (!pendingStageEdit) return;
    const label = pendingStageEdit.label.trim();
    if (!label) {
      setError('Stage name cannot be empty.');
      return;
    }
    const { mode, index } = pendingStageEdit;
    if (mode === 'rename') {
      setStages((prev) => prev.map((st, i) => (i === index ? { ...st, label } : st)));
    } else {
      const insertAt = mode === 'add_before' ? index : index + 1;
      const newStage: SolarProgressStage = {
        key: `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        label,
        status: 'Not Started',
        start_date: '',
        completion_date: '',
        responsible_name: '',
        responsible_mobile: '',
        doc_attached: false,
      };
      setStages((prev) => {
        const next = [...prev];
        next.splice(insertAt, 0, newStage);
        return next;
      });
    }
    setPendingStageEdit(null);
    setError('');
  };

  const addLog = () => {
    setLogs((prev) => [
      { id: uid(), date: todayYmd(), type: 'P', work_done: '', parts_action: '', done_by: '' },
      ...prev,
    ]);
  };

  const updateLog = (id: string, patch: Partial<SolarMaintenanceLog>) => {
    setLogs((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const handleUnlockAcOverride = async () => {
    if (!acPasswordInput.trim()) {
      setAcPwError('Enter Master Password.');
      return;
    }
    setVerifyingAcPw(true);
    setAcPwError('');
    try {
      await apiRequest('/api/auth/verify', {
        method: 'POST',
        body: { password: acPasswordInput },
      });
      setAcVerifiedPassword(acPasswordInput);
      setAcOverrideEnabled(true);
      if (!verifiedAc || Number(verifiedAc) <= 0) setVerifiedAc(String(siteData.acKw));
      setAcPasswordPromptOpen(false);
      setAcPasswordInput('');
    } catch (err) {
      setAcPwError(err instanceof Error ? err.message : 'Incorrect Master Password.');
    } finally {
      setVerifyingAcPw(false);
    }
  };

  const handleSave = async () => {
    const acChanged =
      acOverrideEnabled !== (siteData.capacitySource === 'manual_override') ||
      (acOverrideEnabled &&
        (Number(verifiedAc) !== Number(siteData.progress?.verified_ac_kw ?? siteData.acKw) ||
          acNote.trim() !== (siteData.acOverrideNote || '')));
    if (acChanged && !acVerifiedPassword) {
      setAcPasswordPromptOpen(true);
      setError('Enter Master Password to save the AC inverter capacity change.');
      return;
    }
    const stagesChanged = stageSig(stages) !== initialStageSig;
    if (stagesChanged && !stageStructureUnlockedPw) {
      setStagePwPromptOpen(true);
      setError('Enter Master Password to save stage additions or renames.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await apiRequest(`/api/projects/${projectId}/sites/${siteData.site.id}/solar-progress`, {
        method: 'PUT',
        body: {
          stages,
          stage_structure_password: stagesChanged ? stageStructureUnlockedPw : '',
          ppa_override_password: ppaOverridePw.trim() || undefined,
          capacity_manual_override: acOverrideEnabled ? 1 : 0,
          verified_ac_kw: acOverrideEnabled && verifiedAc !== '' ? Number(verifiedAc) : null,
          ac_override_note: acOverrideEnabled ? acNote.trim() : '',
          ac_override_password: acChanged ? acVerifiedPassword : '',
          maintenance_logs: logs,
        },
      });
      await onSaved();
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save progress.';
      setError(msg);
      if (/ppa|work\s*order|execution/i.test(msg)) {
        setPpaOverrideOpen(true);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeModalBackdrop
      open
      onClose={onClose}
      disabled={saving}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-2 sm:p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {siteData.site.site_code} — {siteData.site.site_name}
            </h3>
            <p className="text-[11px] text-slate-500 font-mono-tabular">
              {siteData.division} · Auto DC: {formatBDNumber(displayDc, 2)} kWp · AC ({acOverrideEnabled ? 'Inverter Override' : 'Auto'}): {formatBDNumber(displayAc, 0)} kW · {siteData.buildings.length} building(s)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                printSolarSiteFormA4(projectTitle, {
                  ...siteData,
                  stages,
                  maintenanceLogs: logs,
                  effectiveDcKwp: displayDc,
                  effectiveAcKw: displayAc,
                  capacitySource: acOverrideEnabled ? 'manual_override' : 'auto_survey',
                  acOverrideNote: acOverrideEnabled ? acNote.trim() : '',
                })
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Printer className="h-3.5 w-3.5" /> Print Site Sheet (A4)
            </button>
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
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5 space-y-5 text-xs">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 font-medium text-red-700 space-y-2">
              <div>{error}</div>
              {ppaOverrideOpen && (
                <div className="flex flex-wrap items-center gap-2 border-t border-red-200 pt-2 text-[11px] text-slate-800">
                  <span className="font-semibold">Emergency Override (Master Password):</span>
                  <input
                    type="password"
                    value={ppaOverridePw}
                    onChange={(e) => setPpaOverridePw(e.target.value)}
                    placeholder="Master password to override PPA/WO gate"
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSave()}
                    disabled={!ppaOverridePw.trim() || saving}
                    className="rounded bg-slate-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Save with Override
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Auto-Merged Building Survey Summary Banner */}
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-emerald-950">
                Auto-Merged from Building Survey Reports ({siteData.buildings.length} building{siteData.buildings.length === 1 ? '' : 's'})
              </div>
              <span className="font-mono-tabular text-[11px] font-semibold text-emerald-800">
                {formatBDNumber(siteData.totalUsableAreaSqft, 2)} sq ft · {formatBDNumber(siteData.totalPanels)} panels · {formatBDNumber(displayDc, 2)} kWp DC / {formatBDNumber(displayAc, 0)} kW AC
              </span>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-emerald-900">
              <span>OPEX / Feasible: <strong>{siteData.feasibleCount}</strong> (OPEX {siteData.opexFeasibleCount})</span>
              <span>CAPEX Suggested: <strong>{siteData.notFeasibleCount}</strong></span>
              {siteData.conditionalCount > 0 && <span>Tin-Shed: <strong>{siteData.conditionalCount}</strong></span>}
              {siteData.surveyStartDate && (
                <span>Survey Date: <strong className="font-mono-tabular">{siteData.surveyStartDate}{siteData.surveyLatestDate && siteData.surveyLatestDate !== siteData.surveyStartDate ? ` → ${siteData.surveyLatestDate}` : ''}</strong></span>
              )}
              {siteData.primarySurveyorName && <span>Surveyor: <strong>{siteData.primarySurveyorName}</strong></span>}
              {siteData.mergedGps && <span>GPS: <strong className="font-mono-tabular">{siteData.mergedGps}</strong></span>}
            </div>
            <div className="text-[11px] text-emerald-900/90">
              <strong>Verdict:</strong> {siteData.siteFeasibilityLabel} — {siteData.notFeasibleReasonsSummary}
            </div>
          </div>

          {/* Customizable Stage Progress Tracker */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-semibold text-slate-900">
                {stages.length}-Stage Project Progress Tracker
              </h4>
              {!stageStructureUnlockedPw ? (
                <button
                  type="button"
                  onClick={() => {
                    setStagePwPromptOpen((v) => !v);
                    setStagePwError('');
                  }}
                  className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-900 hover:bg-amber-100"
                >
                  <Lock className="h-3 w-3" /> Unlock Add / Rename Stages
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-emerald-700">
                  <Unlock className="h-3 w-3" /> Stage editing unlocked
                </span>
              )}
            </div>

            {stagePwPromptOpen && !stageStructureUnlockedPw && (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[11px]">
                <Lock className="h-3.5 w-3.5 text-amber-800 shrink-0" />
                <span className="font-medium text-amber-950">Master Password to add or rename stages:</span>
                <input
                  type="password"
                  value={stagePwInput}
                  onChange={(e) => setStagePwInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleVerifyStagePw();
                    }
                  }}
                  placeholder="Enter password"
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                />
                <button
                  type="button"
                  disabled={verifyingStagePw}
                  onClick={() => void handleVerifyStagePw()}
                  className="rounded bg-slate-900 px-2.5 py-1 font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {verifyingStagePw ? 'Checking...' : 'Unlock'}
                </button>
                <button
                  type="button"
                  onClick={() => setStagePwPromptOpen(false)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-slate-700"
                >
                  Cancel
                </button>
                {stagePwError && <span className="font-semibold text-red-700">{stagePwError}</span>}
              </div>
            )}

            <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
              {stages.map((st, idx) => (
                <div key={st.key} className="p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
                      <span className="font-mono-tabular text-slate-500">{idx + 1}.</span>
                      <span>{st.label}</span>
                      {st.key === 'physical_inspection' && siteData.buildings.length > 0 && (
                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                          Auto-synced from survey
                        </span>
                      )}
                      <div className="ml-1 inline-flex items-center gap-1 text-[10px] font-medium">
                        <button
                          type="button"
                          onClick={() => openStageAction('add_before', idx)}
                          className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-slate-700 hover:bg-slate-100"
                          title={`Add stage before "${st.label}" (password required)`}
                        >
                          + Before
                        </button>
                        <button
                          type="button"
                          onClick={() => openStageAction('add_after', idx)}
                          className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-slate-700 hover:bg-slate-100"
                          title={`Add stage after "${st.label}" (password required)`}
                        >
                          + After
                        </button>
                        <button
                          type="button"
                          onClick={() => openStageAction('rename', idx)}
                          className="rounded border border-slate-300 bg-white p-0.5 text-slate-600 hover:bg-slate-100"
                          title={`Rename "${st.label}" (password required)`}
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <select
                        value={st.status}
                        onChange={(e) => updateStage(st.key, { status: e.target.value as SolarStageStatus })}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium"
                      >
                        <option value="Not Started">Not Started</option>
                        <option value="In Progress">In Progress</option>
                        <option value="Submitted / Review">Submitted / Review</option>
                        <option value="Completed & Approved">Completed &amp; Approved</option>
                      </select>
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={st.doc_attached}
                          onChange={(e) => updateStage(st.key, { doc_attached: e.target.checked })}
                        />
                        Doc Attached
                      </label>
                    </div>
                  </div>

                  {pendingStageEdit && pendingStageEdit.index === idx && (
                    <div className="flex flex-wrap items-center gap-2 rounded-md border border-indigo-200 bg-indigo-50/70 p-2 text-[11px]">
                      <span className="font-semibold text-indigo-950">
                        {pendingStageEdit.mode === 'rename'
                          ? `Rename "${st.label}":`
                          : pendingStageEdit.mode === 'add_before'
                            ? `New stage BEFORE "${st.label}":`
                            : `New stage AFTER "${st.label}":`}
                      </span>
                      <input
                        type="text"
                        autoFocus
                        value={pendingStageEdit.label}
                        onChange={(e) => setPendingStageEdit({ ...pendingStageEdit, label: e.target.value })}
                        placeholder="e.g., Net Metering Approval, MoU, Site Handover..."
                        className="flex-1 min-w-[180px] rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                      <button
                        type="button"
                        onClick={applyPendingStageEdit}
                        className="rounded bg-slate-900 px-2.5 py-1 font-semibold text-white hover:bg-slate-800"
                      >
                        Apply
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingStageEdit(null)}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-slate-700"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    <div>
                      <label className="text-[10px] text-slate-500">Start Date</label>
                      <input
                        type="date"
                        value={st.start_date}
                        onChange={(e) => updateStage(st.key, { start_date: e.target.value })}
                        className="w-full rounded border border-slate-300 px-2 py-1 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500">
                        {st.key === 'cod'
                          ? isBothProject
                            ? 'COD / Handover Date'
                            : isCapexProject
                              ? 'Handover Date'
                              : 'COD Date'
                          : 'Completion Date'}
                      </label>
                      <input
                        type="date"
                        value={st.completion_date}
                        onChange={(e) => updateStage(st.key, { completion_date: e.target.value })}
                        className="w-full rounded border border-slate-300 px-2 py-1 font-mono-tabular"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500">Responsible Name</label>
                      <input
                        type="text"
                        value={st.responsible_name}
                        onChange={(e) => updateStage(st.key, { responsible_name: e.target.value })}
                        placeholder="Person name"
                        className="w-full rounded border border-slate-300 px-2 py-1"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500">Mobile No.</label>
                      <input
                        type="text"
                        value={st.responsible_mobile}
                        onChange={(e) => updateStage(st.key, { responsible_mobile: e.target.value })}
                        placeholder="01XXXXXXXXX"
                        className="w-full rounded border border-slate-300 px-2 py-1 font-mono-tabular"
                      />
                    </div>
                  </div>
                  {st.key === 'physical_inspection' && (
                    <div className="pt-1.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-200 bg-emerald-50/50 px-3 py-2">
                        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 font-mono-tabular text-[11.5px]">
                          <span>
                            <span className="font-sans text-[10px] text-slate-500 block">DC Capacity (Always Auto from Survey)</span>
                            <strong className="text-emerald-900 text-xs">{formatBDNumber(displayDc, 2)} kWp</strong>
                          </span>
                          <span>
                            <span className="font-sans text-[10px] text-slate-500 block">
                              AC Capacity ({acOverrideEnabled ? 'Inverter Override' : 'Auto from Survey'})
                            </span>
                            <strong className={acOverrideEnabled ? 'text-amber-800 text-xs' : 'text-slate-900 text-xs'}>
                              {formatBDNumber(displayAc, 0)} kW
                            </strong>
                            {acOverrideEnabled && acNote && (
                              <span className="ml-1.5 font-sans text-[10px] text-amber-800">({acNote})</span>
                            )}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {!acVerifiedPassword ? (
                            <button
                              type="button"
                              onClick={() => {
                                setAcPasswordPromptOpen((p) => !p);
                                setAcPwError('');
                              }}
                              className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                            >
                              <Lock className="h-3 w-3" /> Change AC Capacity (Password)
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-emerald-700">
                              <Unlock className="h-3 w-3" /> AC Unlocked
                            </span>
                          )}
                          {acOverrideEnabled && acVerifiedPassword && (
                            <button
                              type="button"
                              onClick={() => {
                                setAcOverrideEnabled(false);
                                setVerifiedAc(String(siteData.acKw));
                                setAcNote('');
                              }}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-[10.5px] text-slate-700 hover:bg-slate-50"
                            >
                              Reset to Auto
                            </button>
                          )}
                        </div>
                      </div>

                      {acPasswordPromptOpen && !acVerifiedPassword && (
                        <div className="rounded-md border border-amber-300 bg-amber-50 p-2.5 space-y-2 max-w-md">
                          <div className="text-[11px] font-semibold text-amber-950">
                            Enter Master Password to change AC Inverter Capacity:
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="password"
                              value={acPasswordInput}
                              onChange={(e) => setAcPasswordInput(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleUnlockAcOverride();
                                }
                              }}
                              placeholder="Master Password"
                              className="flex-1 rounded border border-amber-300 bg-white px-2.5 py-1 text-xs"
                            />
                            <button
                              type="button"
                              disabled={verifyingAcPw}
                              onClick={handleUnlockAcOverride}
                              className="rounded bg-amber-700 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-60"
                            >
                              {verifyingAcPw ? '...' : 'Unlock'}
                            </button>
                          </div>
                          {acPwError && <div className="text-[11px] text-red-700">{acPwError}</div>}
                        </div>
                      )}

                      {acOverrideEnabled && acVerifiedPassword && (
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 max-w-lg rounded-md border border-amber-200 bg-amber-50/40 p-2.5">
                          <div>
                            <label className="text-[10px] font-medium text-amber-900">AC Inverter Capacity (kW)</label>
                            <input
                              type="number"
                              step="1"
                              min="0"
                              value={verifiedAc}
                              onChange={(e) => setVerifiedAc(e.target.value)}
                              className="w-full rounded border border-amber-300 bg-white px-2 py-1 font-mono-tabular"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-medium text-amber-900">Inverter Model / Reason Note</label>
                            <input
                              type="text"
                              value={acNote}
                              onChange={(e) => setAcNote(e.target.value)}
                              placeholder="e.g., 2×50 kW Sungrow string inverter"
                              className="w-full rounded border border-amber-300 bg-white px-2 py-1"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Maintenance History Log */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="font-semibold text-slate-900">Maintenance History Log ({logs.length})</h4>
                <p className="text-[11px] text-slate-500">P = Preventive · C = Corrective · I = Inspection</p>
              </div>
              <button
                type="button"
                onClick={addLog}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 font-semibold text-white hover:bg-slate-800"
              >
                <Plus className="h-3.5 w-3.5" /> Add Log
              </button>
            </div>

            {logs.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-300 py-6 text-center text-slate-500">
                No maintenance records logged yet. Click &ldquo;+ Add Log&rdquo; to record preventive, corrective, or inspection visits.
              </p>
            ) : (
              <div className="space-y-2">
                {logs.map((lg) => (
                  <div key={lg.id} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 p-2.5 sm:grid-cols-12 items-start">
                    <input
                      type="date"
                      value={lg.date}
                      onChange={(e) => updateLog(lg.id, { date: e.target.value })}
                      className="sm:col-span-2 rounded border border-slate-300 px-2 py-1 font-mono-tabular"
                    />
                    <select
                      value={lg.type}
                      onChange={(e) => updateLog(lg.id, { type: e.target.value as 'P' | 'C' | 'I' })}
                      className="sm:col-span-1 rounded border border-slate-300 bg-white px-1.5 py-1 font-semibold"
                    >
                      <option value="P">P</option>
                      <option value="C">C</option>
                      <option value="I">I</option>
                    </select>
                    <input
                      type="text"
                      value={lg.work_done}
                      onChange={(e) => updateLog(lg.id, { work_done: e.target.value })}
                      placeholder="Work done / issue found"
                      className="sm:col-span-3 rounded border border-slate-300 px-2 py-1"
                    />
                    <input
                      type="text"
                      value={lg.parts_action}
                      onChange={(e) => updateLog(lg.id, { parts_action: e.target.value })}
                      placeholder="Parts used / action taken"
                      className="sm:col-span-3 rounded border border-slate-300 px-2 py-1"
                    />
                    <div className="sm:col-span-3 flex gap-1">
                      <input
                        type="text"
                        value={lg.done_by}
                        onChange={(e) => updateLog(lg.id, { done_by: e.target.value })}
                        placeholder="Done by"
                        className="w-full rounded border border-slate-300 px-2 py-1"
                      />
                      <button
                        type="button"
                        onClick={() => setLogs((prev) => prev.filter((x) => x.id !== lg.id))}
                        className="p-1 text-slate-400 hover:text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:px-5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-60"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {saving ? 'Saving...' : 'Save Progress & Log'}
          </button>
        </div>
      </div>
    </SafeModalBackdrop>
  );
};
