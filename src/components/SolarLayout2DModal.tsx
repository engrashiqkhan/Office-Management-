import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Image as ImageIcon,
  Loader2,
  Printer,
  Sparkles,
  X,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { SafeModalBackdrop } from './SafeModalBackdrop';
import {
  calcBlockPanels,
  comparePanelPresets,
  formatBDNumber,
  round2,
  type BlockPanelCalcResult,
} from '../lib/solarCalculations';
import type { RoofBlockRow, SolarAssumptions } from '../types/office';

interface SolarLayoutAdvice {
  summary: string;
  equalGapAdvice: string;
  stringingHint: string;
  inverterSuggestion: string;
  panelRecommendation: string;
  approvalNote: string;
  disclaimer: string;
  source: 'ai' | 'local';
}

interface SolarLayout2DModalProps {
  projectId: number;
  projectTitle: string;
  siteName?: string;
  buildingName: string;
  roofType: string;
  roofBlocks: RoofBlockRow[];
  assumptions: SolarAssumptions;
  blockageEveryFt?: number | null;
  blockageWidthFt?: number | null;
  onClose: () => void;
}

function escHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface ZoneGeo {
  idx: number;
  label: string;
  nsFt: number;
  ewFt: number;
  nsIn: number;
  ewIn: number;
  calc: BlockPanelCalcResult;
  // Local coordinates inside its own cell box
  cellX: number;
  cellY: number;
  cellW: number;
  cellH: number;
  rx: number;
  ry: number;
  roofPxW: number;
  roofPxH: number;
  northSpaceFt: number;
  southSpaceFt: number;
  westSpaceFt: number;
  eastSpaceFt: number;
  rowRects: Array<{
    rowIdx: number;
    y: number;
    h: number;
    panels: Array<{ x: number; y: number; w: number; h: number; key: string }>;
  }>;
  gapBands: Array<{
    gapIdx: number;
    y: number;
    h: number;
    gapIn: number;
  }>;
  blockages: Array<{ x: number; w: number }>;
}

export const SolarLayout2DModal: React.FC<SolarLayout2DModalProps> = ({
  projectId,
  projectTitle,
  siteName,
  buildingName,
  roofType,
  roofBlocks,
  assumptions,
  blockageEveryFt,
  blockageWidthFt,
  onClose,
}) => {
  const [showDimensions, setShowDimensions] = useState<boolean>(true);
  const [showRowLabels, setShowRowLabels] = useState<boolean>(true);
  const [aiLoading, setAiLoading] = useState<boolean>(false);
  const [aiAdvice, setAiAdvice] = useState<SolarLayoutAdvice | null>(null);
  const [aiError, setAiError] = useState<string>('');
  const svgRef = useRef<SVGSVGElement | null>(null);

  const validBlocks = useMemo(() => {
    return roofBlocks
      .map((blk, idx) => {
        const calc = calcBlockPanels(blk, assumptions, blockageEveryFt, blockageWidthFt);
        return { blk, idx, calc };
      })
      .filter((x) => Number(x.blk.ns_ft) > 0 && Number(x.blk.ew_ft) > 0);
  }, [roofBlocks, assumptions, blockageEveryFt, blockageWidthFt]);

  const totals = useMemo(() => {
    const panels = validBlocks.reduce((s, x) => s + x.calc.panels, 0);
    const watt = panels * assumptions.panel_watt;
    const kwp = round2(watt / 1000);
    const acKw = Math.round(kwp / (assumptions.dc_ac_ratio > 0 ? assumptions.dc_ac_ratio : 1.2));
    const areaSqft = round2(validBlocks.reduce((s, x) => s + (Number(x.blk.area_sqft) || 0), 0));
    const optCount = validBlocks.filter((x) => x.calc.optimized).length;
    const appCount = validBlocks.filter((x) => x.calc.requiresApproval).length;
    return { panels, watt, kwp, acKw, areaSqft, optCount, appCount };
  }, [validBlocks, assumptions]);

  const presetComparisons = useMemo(
    () =>
      comparePanelPresets(
        validBlocks.map((v) => v.blk),
        assumptions,
        blockageEveryFt,
        blockageWidthFt
      ),
    [validBlocks, assumptions, blockageEveryFt, blockageWidthFt]
  );

  // Build ONE unified multi-zone SVG sheet (ALL Zones: Zone 1, Zone 2, Zone 3... on ONE single page!)
  const sheetGeo = useMemo(() => {
    const zCount = validBlocks.length;
    if (zCount === 0) return null;

    const cols = zCount === 1 ? 1 : zCount <= 4 ? 2 : 3;
    const rows = Math.ceil(zCount / cols);
    const canvasW = 1040;
    const headerH = 54;
    const footerH = 26;
    const outerPad = 14;
    const cellGap = 12;
    const cellW = (canvasW - outerPad * 2 - cellGap * (cols - 1)) / cols;
    const cellH = zCount === 1 ? 470 : rows === 1 ? 390 : rows === 2 ? 290 : 230;
    const canvasH = headerH + outerPad + rows * cellH + (rows - 1) * cellGap + outerPad + footerH;

    const panelLenIn = assumptions.panel_length_ft * 12;
    const panelWidIn = assumptions.panel_width_in;
    const jointGapIn = Math.max(0, Number(assumptions.joint_gap_in) || 0);
    const pitchWidIn = panelWidIn + jointGapIn;

    const zones: ZoneGeo[] = validBlocks.map((item, zIdx) => {
      const col = zIdx % cols;
      const row = Math.floor(zIdx / cols);
      const cellX = outerPad + col * (cellW + cellGap);
      const cellY = headerH + outerPad + row * (cellH + cellGap);

      const nsFt = Number(item.blk.ns_ft) || 0;
      const ewFt = Number(item.blk.ew_ft) || 0;
      const nsIn = nsFt * 12;
      const ewIn = ewFt * 12;
      const { calc } = item;

      // Reserve clean margins inside each Zone box for title + N/S/E/W directional free-space labels
      const padL = zCount === 1 ? 74 : 56;
      const padR = zCount === 1 ? 92 : 66;
      const padT = zCount === 1 ? 56 : 52;
      const padB = zCount === 1 ? 46 : 38;
      const drawW = Math.max(40, cellW - padL - padR);
      const drawH = Math.max(40, cellH - padT - padB);
      const scale = Math.min(drawW / ewIn, drawH / nsIn);

      const roofPxW = ewIn * scale;
      const roofPxH = nsIn * scale;
      const rx = cellX + padL + (drawW - roofPxW) / 2;
      const ry = cellY + padT + (drawH - roofPxH) / 2;

      const startNsOffsetIn = Math.max(0, (nsIn - calc.usedNsIn) / 2);
      const usedEwIn =
        calc.panelsPerRow > 0
          ? calc.panelsPerRow * panelWidIn + Math.max(0, calc.panelsPerRow - 1) * jointGapIn
          : 0;
      const startEwOffsetIn = Math.max(0, (ewIn - usedEwIn) / 2);

      // Repeating E-W blockage columns (if configured)
      const blockages: Array<{ x: number; w: number }> = [];
      const colPositionsIn: number[] = [];
      if (blockageEveryFt && blockageEveryFt > 0 && blockageWidthFt && blockageWidthFt > 0) {
        const everyIn = blockageEveryFt * 12;
        const bwIn = blockageWidthFt * 12;
        let cursorIn = 0;
        let stretchIdx = 0;
        while (cursorIn < ewIn) {
          const stretchEnd = Math.min(ewIn, (stretchIdx + 1) * everyIn - bwIn);
          let pCursor = cursorIn;
          while (pCursor + panelWidIn <= stretchEnd + 0.001 && colPositionsIn.length < calc.panelsPerRow) {
            colPositionsIn.push(pCursor);
            pCursor += pitchWidIn;
          }
          const blkStart = (stretchIdx + 1) * everyIn - bwIn;
          if (blkStart < ewIn) {
            blockages.push({
              x: rx + blkStart * scale,
              w: Math.min(bwIn, ewIn - blkStart) * scale,
            });
          }
          cursorIn = (stretchIdx + 1) * everyIn;
          stretchIdx += 1;
          if (stretchIdx > 100) break;
        }
      } else {
        for (let c = 0; c < calc.panelsPerRow; c++) {
          colPositionsIn.push(startEwOffsetIn + c * pitchWidIn);
        }
      }

      const rowRects: ZoneGeo['rowRects'] = [];
      for (let r = 0; r < calc.rows; r++) {
        const yIn = startNsOffsetIn + r * (panelLenIn + calc.effectiveGapIn);
        const py = ry + yIn * scale;
        const ph = panelLenIn * scale;
        const panels = colPositionsIn.map((cxIn, c) => ({
          x: rx + cxIn * scale,
          y: py,
          w: panelWidIn * scale,
          h: ph,
          key: `${zIdx}_${r}_${c}`,
        }));
        rowRects.push({ rowIdx: r, y: py, h: ph, panels });
      }

      const gapBands: ZoneGeo['gapBands'] = [];
      for (let g = 0; g < calc.rows - 1; g++) {
        const topRow = rowRects[g];
        const nextRow = rowRects[g + 1];
        gapBands.push({
          gapIdx: g,
          y: topRow.y + topRow.h,
          h: Math.max(0, nextRow.y - (topRow.y + topRow.h)),
          gapIn: calc.effectiveGapIn,
        });
      }

      return {
        idx: zIdx,
        label: item.blk.label || `Zone ${zIdx + 1}`,
        nsFt,
        ewFt,
        nsIn,
        ewIn,
        calc,
        cellX,
        cellY,
        cellW,
        cellH,
        rx,
        ry,
        roofPxW,
        roofPxH,
        northSpaceFt: round2(startNsOffsetIn / 12),
        southSpaceFt: round2(startNsOffsetIn / 12),
        westSpaceFt: round2(startEwOffsetIn / 12),
        eastSpaceFt: round2(startEwOffsetIn / 12),
        rowRects,
        gapBands,
        blockages,
      };
    });

    return { canvasW, canvasH, zones, footerH, cols, rows };
  }, [validBlocks, assumptions, blockageEveryFt, blockageWidthFt]);

  const handleRunAiAdvice = async () => {
    setAiLoading(true);
    setAiError('');
    try {
      const res = await apiRequest<{ ok: boolean; advice: SolarLayoutAdvice }>(
        `/api/projects/${projectId}/solar/ai-layout-advice`,
        {
          method: 'POST',
          body: {
            siteName,
            buildingName,
            roofType,
            panelWatt: assumptions.panel_watt,
            panelLengthFt: assumptions.panel_length_ft,
            panelWidthIn: assumptions.panel_width_in,
            jointGapIn: assumptions.joint_gap_in ?? 0,
            rowGapFt: assumptions.row_gap_ft,
            maxShrinkIn: assumptions.walkway_shrink_in,
            dcAcRatio: assumptions.dc_ac_ratio,
            totalAreaSqft: totals.areaSqft,
            totalPanels: totals.panels,
            totalKwp: totals.kwp,
            suggestedAcKw: totals.acKw,
            blocks: validBlocks.map((v) => ({
              label: v.blk.label,
              nsFt: Number(v.blk.ns_ft),
              ewFt: Number(v.blk.ew_ft),
              rows: v.calc.rows,
              panelsPerRow: v.calc.panelsPerRow,
              panels: v.calc.panels,
              numGaps: v.calc.numGaps,
              standardGapIn: v.calc.standardGapIn,
              effectiveGapIn: v.calc.effectiveGapIn,
              optimized: v.calc.optimized,
              requiresApproval: v.calc.requiresApproval,
              optimizedTotalIn: v.calc.optimizedTotalIn,
              optimizedPerGapIn: v.calc.optimizedPerGapIn,
              areaUtilizationPct: v.calc.areaUtilizationPct,
            })),
            presetComparisons: presetComparisons.map((c) => ({
              label: c.preset.label,
              watt: c.preset.panel_watt,
              panels: c.panels,
              kwp: c.kwp,
            })),
          },
        }
      );
      setAiAdvice(res.advice);
    } catch (err: any) {
      setAiError(err?.message || 'Could not generate layout notes.');
    } finally {
      setAiLoading(false);
    }
  };

  const getSvgString = (): string => {
    if (!svgRef.current) return '';
    const clone = svgRef.current.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    return new XMLSerializer().serializeToString(clone);
  };

  const handleDownloadSvg = () => {
    const svgStr = getSvgString();
    if (!svgStr) return;
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${buildingName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_All_Zones_2D_Layout.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadPng = () => {
    const svgStr = getSvgString();
    if (!svgStr || !sheetGeo) return;
    const img = new Image();
    const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = sheetGeo.canvasW * scale;
      canvas.height = sheetGeo.canvasH * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngUrl = canvas.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `${buildingName.replace(/[^a-zA-Z0-9_-]+/g, '_')}_All_Zones_2D_Layout.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const handlePrintA4 = () => {
    const svgStr = getSvgString();
    if (!svgStr || !sheetGeo) return;
    const html = `<!doctype html>
    <html><head><meta charset="utf-8"><title>${escHtml(buildingName)} - All Zones 2D Layout</title>
    <style>
      @page { size: A4 landscape; margin: 8mm; }
      body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 0; font-size: 9.5px; }
      .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #0f172a; padding-bottom: 4px; margin-bottom: 6px; }
      h1 { font-size: 14px; margin: 0; }
      .meta { font-size: 8.5px; color: #475569; margin-top: 2px; }
      .canvas { border: 1px solid #cbd5e1; padding: 4px; text-align: center; }
      .canvas svg { width: 100%; max-height: 150mm; height: auto; }
      .footer { margin-top: 5px; padding-top: 3px; border-top: 1px solid #cbd5e1; display: flex; justify-content: space-between; font-size: 8px; color: #475569; }
    </style></head>
    <body>
      <div class="head">
        <div>
          <h1>${escHtml(buildingName)} — All ${sheetGeo.zones.length} Zone(s) on Single Sheet</h1>
          <div class="meta">${escHtml(projectTitle)}${siteName ? ` &middot; ${escHtml(siteName)}` : ''} &middot; Roof: ${escHtml(roofType)} &middot; Panel: ${assumptions.panel_watt}W (${assumptions.panel_length_ft} ft &times; ${assumptions.panel_width_in} in) &middot; Total: ${totals.panels} pcs / ${totals.kwp.toFixed(2)} kWp DC</div>
        </div>
        <div style="text-align:right;font-size:8.5px;color:#475569">PRELIMINARY ONLY<br/>Final Design by Design Team</div>
      </div>
      <div class="canvas">${svgStr}</div>
      ${aiAdvice ? `<div style="margin-top:4px;font-size:8.5px;"><strong>Notes:</strong> ${escHtml(aiAdvice.summary)} ${escHtml(aiAdvice.stringingHint)}</div>` : ''}
      <div class="footer">
        <span>All zones shown on 1 page with N/S/E/W free-space markings — Final drawings by Design Team.</span>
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
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 1200);
      }
    }, 250);
  };

  const gapStrokeColor = (calc: BlockPanelCalcResult) =>
    calc.requiresApproval ? '#dc2626' : calc.optimized ? '#d97706' : '#64748b';
  const gapFillColor = (calc: BlockPanelCalcResult) =>
    calc.requiresApproval ? 'rgba(254, 226, 226, 0.72)' : calc.optimized ? 'rgba(254, 243, 199, 0.72)' : 'rgba(241, 245, 249, 0.7)';

  return (
    <SafeModalBackdrop
      open
      onClose={onClose}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/60 p-2 sm:p-4 backdrop-blur-xs"
    >
      <div className="flex max-h-[95vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl border border-slate-200">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-900 px-4 py-3 text-white">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold truncate">
              2D Preliminary Auto Layout (All Zones on 1 Page) — {buildingName}
            </h3>
            <p className="text-[11px] text-slate-300 truncate">
              {siteName ? `${siteName} · ` : ''}
              {assumptions.panel_watt}W ({assumptions.panel_length_ft} ft × {assumptions.panel_width_in} in) · {validBlocks.length} Zone(s) · N/S/E/W Free-Space Markings · Final by Design Team
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleRunAiAdvice}
              disabled={aiLoading || validBlocks.length === 0}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {aiLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              AI Design Notes
            </button>
            <button
              type="button"
              onClick={handleDownloadPng}
              disabled={!sheetGeo}
              className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-white/20 disabled:opacity-40"
              title="Download Single-Page PNG"
            >
              <ImageIcon className="h-3.5 w-3.5" /> PNG
            </button>
            <button
              type="button"
              onClick={handleDownloadSvg}
              disabled={!sheetGeo}
              className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-white/20 disabled:opacity-40"
              title="Download Single-Page SVG"
            >
              <Download className="h-3.5 w-3.5" /> SVG
            </button>
            <button
              type="button"
              onClick={handlePrintA4}
              disabled={!sheetGeo}
              className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-white/20 disabled:opacity-40"
              title="Print ALL Zones on 1 A4 Landscape Page"
            >
              <Printer className="h-3.5 w-3.5" /> Print 1 Page
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              title="Close (Esc)"
              className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50">
          {validBlocks.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-xs text-slate-600">
              No roof zones with valid <strong>N-S (ft)</strong> and <strong>E-W (ft)</strong> dimensions found yet. Enter roof measurements in Section 2 to generate the single-page 2D layout.
            </div>
          ) : (
            <>
              {/* Combined Building Summary Bar + Controls */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-md border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-900">
                    {validBlocks.length} Zone(s) Combined
                  </span>
                  <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-mono-tabular font-semibold text-emerald-900">
                    {formatBDNumber(totals.panels)} pcs · {totals.kwp.toFixed(2)} kWp DC / {totals.acKw} kW AC
                  </span>
                  <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-mono-tabular text-slate-700">
                    {formatBDNumber(totals.areaSqft, 0)} sq ft
                  </span>
                  {totals.appCount > 0 ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-800">
                      <AlertTriangle className="h-3 w-3" /> {totals.appCount} zone(s) approval req. (&gt;2&quot;)
                    </span>
                  ) : totals.optCount > 0 ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900">
                      <CheckCircle2 className="h-3 w-3" /> {totals.optCount} zone(s) optimized (≤2&quot; safe)
                    </span>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-700">
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showDimensions}
                      onChange={(e) => setShowDimensions(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    N/S/E/W Space &amp; Gaps
                  </label>
                  <label className="inline-flex items-center gap-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showRowLabels}
                      onChange={(e) => setShowRowLabels(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    Row Labels
                  </label>
                </div>
              </div>

              {/* Unified Single-Page Multi-Zone SVG Canvas */}
              {sheetGeo && (
                <div className="rounded-xl border border-slate-300 bg-white p-2 shadow-inner overflow-x-auto">
                  <svg
                    ref={svgRef}
                    viewBox={`0 0 ${sheetGeo.canvasW} ${sheetGeo.canvasH}`}
                    className="w-full h-auto select-none"
                  >
                    <defs>
                      <pattern
                        id="blockageHatch"
                        width="8"
                        height="8"
                        patternUnits="userSpaceOnUse"
                        patternTransform="rotate(45)"
                      >
                        <rect width="8" height="8" fill="#e2e8f0" />
                        <line x1="0" y1="0" x2="0" y2="8" stroke="#94a3b8" strokeWidth="2.5" />
                      </pattern>
                    </defs>

                    <rect x="0" y="0" width={sheetGeo.canvasW} height={sheetGeo.canvasH} fill="#ffffff" />

                    {/* Unified Sheet Header */}
                    <rect x="0" y="0" width={sheetGeo.canvasW} height="50" fill="#0f2942" />
                    <text x="16" y="21" fontSize="13" fontWeight="700" fill="#ffffff" fontFamily="Arial, sans-serif">
                      {buildingName} — Preliminary 2D Layout ({sheetGeo.zones.length} Zone{sheetGeo.zones.length > 1 ? 's' : ''} on 1 Page)
                    </text>
                    <text x="16" y="38" fontSize="10" fill="#cbd5e1" fontFamily="Arial, sans-serif">
                      {siteName ? `${siteName} · ` : ''}Total: {formatBDNumber(totals.panels)} panels × {assumptions.panel_watt}W = {totals.kwp.toFixed(2)} kWp DC / {totals.acKw} kW AC · Free space marked on N / S / E / W sides
                    </text>
                    <g transform={`translate(${sheetGeo.canvasW - 34}, 25)`}>
                      <circle cx="0" cy="0" r="15" fill="#1e3a5f" stroke="#94a3b8" strokeWidth="0.9" />
                      <polygon points="0,-10 4,3 0,0 -4,3" fill="#f59e0b" />
                      <text x="0" y="11" textAnchor="middle" fontSize="7.5" fontWeight="700" fill="#ffffff">N</text>
                    </g>

                    {/* Render ALL Zones Side-by-Side on the Same Page */}
                    {sheetGeo.zones.map((z) => {
                      const compact = sheetGeo.zones.length > 2;
                      return (
                        <g key={z.idx}>
                          {/* Zone outer frame */}
                          <rect
                            x={z.cellX}
                            y={z.cellY}
                            width={z.cellW}
                            height={z.cellH}
                            rx="6"
                            fill="#f8fafc"
                            stroke={z.calc.requiresApproval ? '#dc2626' : z.calc.optimized ? '#d97706' : '#cbd5e1'}
                            strokeWidth="1.2"
                          />
                          {/* Zone header strip */}
                          <rect
                            x={z.cellX}
                            y={z.cellY}
                            width={z.cellW}
                            height={26}
                            rx="5"
                            fill="#e2e8f0"
                          />
                          <text
                            x={z.cellX + 8}
                            y={z.cellY + 12}
                            fontSize={compact ? '9.5' : '10.5'}
                            fontWeight="700"
                            fill="#0f2942"
                            fontFamily="Arial, sans-serif"
                          >
                            Zone {z.idx + 1}: {z.label} ({z.nsFt} ft N-S × {z.ewFt} ft E-W)
                          </text>
                          <text
                            x={z.cellX + 8}
                            y={z.cellY + 23}
                            fontSize={compact ? '8' : '9'}
                            fill="#334155"
                            fontFamily="monospace"
                          >
                            {z.calc.rows} rows × {z.calc.panelsPerRow}/row = {z.calc.panels} pcs ({(z.calc.watt / 1000).toFixed(2)} kWp) · Gap: {z.calc.effectiveGapIn}&quot; eq.{z.calc.requiresApproval ? ' [APPROVAL]' : z.calc.optimized ? ' [SAFE OPT]' : ''}
                          </text>

                          {/* Roof outline */}
                          <rect
                            x={z.rx}
                            y={z.ry}
                            width={z.roofPxW}
                            height={z.roofPxH}
                            fill="#ffffff"
                            stroke="#1e293b"
                            strokeWidth="1.6"
                          />

                          {/* Equal inter-row gap bands */}
                          {z.gapBands.map((gb) => (
                            <g key={gb.gapIdx}>
                              <rect
                                x={z.rx + 1}
                                y={gb.y}
                                width={Math.max(0, z.roofPxW - 2)}
                                height={gb.h}
                                fill={gapFillColor(z.calc)}
                              />
                              {showDimensions && gb.h >= 7 && (
                                <text
                                  x={z.rx + z.roofPxW / 2}
                                  y={gb.y + gb.h / 2 + 2.5}
                                  textAnchor="middle"
                                  fontSize={Math.min(8.5, Math.max(6, gb.h * 0.65))}
                                  fontWeight="600"
                                  fill={gapStrokeColor(z.calc)}
                                  fontFamily="monospace"
                                >
                                  {gb.gapIn}&quot;
                                </text>
                              )}
                            </g>
                          ))}

                          {/* Blockages */}
                          {z.blockages.map((bl, bi) => (
                            <rect
                              key={bi}
                              x={bl.x}
                              y={z.ry + 1}
                              width={bl.w}
                              height={Math.max(0, z.roofPxH - 2)}
                              fill="url(#blockageHatch)"
                              stroke="#64748b"
                              strokeWidth="0.6"
                            />
                          ))}

                          {/* PV Panels */}
                          {z.rowRects.map((row) => (
                            <g key={row.rowIdx}>
                              {row.panels.map((p) => (
                                <rect
                                  key={p.key}
                                  x={p.x}
                                  y={p.y}
                                  width={Math.max(1.2, p.w)}
                                  height={Math.max(1.2, p.h)}
                                  fill="#1e3a8a"
                                  stroke="#93c5fd"
                                  strokeWidth={p.w > 6 ? 0.55 : 0.25}
                                />
                              ))}
                              {showRowLabels && (
                                <text
                                  x={z.rx + z.roofPxW + 4}
                                  y={row.y + row.h / 2 + 2.5}
                                  fontSize={compact ? '6.5' : '8'}
                                  fontWeight="600"
                                  fill="#334155"
                                  fontFamily="monospace"
                                >
                                  R{row.rowIdx + 1}
                                </text>
                              )}
                            </g>
                          ))}

                          {/* Explicit N / S / E / W Directional Free-Space Labels */}
                          {showDimensions && (
                            <g fontFamily="monospace" fontWeight="700" fontSize={compact ? '7.5' : '9'}>
                              {/* NORTH (top) */}
                              <text
                                x={z.rx + z.roofPxW / 2}
                                y={z.ry - 6}
                                textAnchor="middle"
                                fill="#0f2942"
                              >
                                N · Free {z.northSpaceFt.toFixed(1)} ft
                              </text>
                              {/* SOUTH (bottom) */}
                              <text
                                x={z.rx + z.roofPxW / 2}
                                y={z.ry + z.roofPxH + 12}
                                textAnchor="middle"
                                fill="#0f2942"
                              >
                                S · Free {z.southSpaceFt.toFixed(1)} ft (↓ South Tilt)
                              </text>
                              {/* WEST (left) */}
                              <text
                                x={z.rx - 8}
                                y={z.ry + z.roofPxH / 2}
                                textAnchor="middle"
                                fill="#0f2942"
                                transform={`rotate(-90 ${z.rx - 8} ${z.ry + z.roofPxH / 2})`}
                              >
                                W · {z.nsFt} ft (Free {z.westSpaceFt.toFixed(1)}')
                              </text>
                              {/* EAST (right) */}
                              <text
                                x={z.rx + z.roofPxW + (showRowLabels ? 24 : 10)}
                                y={z.ry + z.roofPxH / 2}
                                textAnchor="middle"
                                fill="#334155"
                                transform={`rotate(90 ${z.rx + z.roofPxW + (showRowLabels ? 24 : 10)} ${z.ry + z.roofPxH / 2})`}
                              >
                                E · Free {z.eastSpaceFt.toFixed(1)}'
                              </text>
                            </g>
                          )}

                          {/* Bottom summary inside zone cell */}
                          <text
                            x={z.cellX + z.cellW / 2}
                            y={z.cellY + z.cellH - 6}
                            textAnchor="middle"
                            fontSize={compact ? '7.2' : '8.2'}
                            fill="#475569"
                            fontFamily="Arial, sans-serif"
                          >
                            Area Util: {z.calc.areaUtilizationPct}% · Equal N-S Slack: {z.calc.slackNsIn}&quot; · E-W Slack: {z.calc.ewSlackIn}&quot;
                          </text>
                        </g>
                      );
                    })}

                    {/* Legend Footer */}
                    <g transform={`translate(16, ${sheetGeo.canvasH - 8})`}>
                      <rect x="0" y="-9" width="12" height="9" fill="#1e3a8a" />
                      <text x="16" y="-1" fontSize="8.8" fill="#334155">PV Module ({assumptions.panel_watt}W)</text>
                      <rect x="130" y="-9" width="12" height="9" fill="rgba(241,245,249,0.9)" stroke="#64748b" strokeWidth="0.6" />
                      <text x="146" y="-1" fontSize="8.8" fill="#334155">Equal Row Gap (Standard / Safe ≤2&quot; / Approval &gt;2&quot;)</text>
                      <text x={sheetGeo.canvasW - 32} y="-1" textAnchor="end" fontSize="8.3" fill="#64748b">
                        Office Management
                      </text>
                    </g>
                  </svg>
                </div>
              )}

              {/* Zone-by-Zone Compact Breakdown Table */}
              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="min-w-full text-[11px] divide-y divide-slate-200">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-1.5 text-left font-semibold">Zone</th>
                      <th className="px-3 py-1.5 text-left font-semibold">Size (N-S × E-W)</th>
                      <th className="px-3 py-1.5 text-center font-semibold">Rows × Cols</th>
                      <th className="px-3 py-1.5 text-right font-semibold">Panels</th>
                      <th className="px-3 py-1.5 text-right font-semibold">DC (kWp)</th>
                      <th className="px-3 py-1.5 text-center font-semibold">Equal Gap</th>
                      <th className="px-3 py-1.5 text-left font-semibold">Free Space (N / S / E / W)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sheetGeo?.zones.map((z) => (
                      <tr key={z.idx}>
                        <td className="px-3 py-1.5 font-semibold text-slate-900">Zone {z.idx + 1} — {z.label}</td>
                        <td className="px-3 py-1.5 font-mono-tabular">{z.nsFt} × {z.ewFt} ft</td>
                        <td className="px-3 py-1.5 text-center font-mono-tabular">{z.calc.rows} × {z.calc.panelsPerRow}</td>
                        <td className="px-3 py-1.5 text-right font-mono-tabular font-semibold">{z.calc.panels}</td>
                        <td className="px-3 py-1.5 text-right font-mono-tabular text-emerald-800 font-semibold">{(z.calc.watt / 1000).toFixed(2)}</td>
                        <td className={`px-3 py-1.5 text-center font-mono-tabular font-semibold ${z.calc.requiresApproval ? 'text-red-700' : z.calc.optimized ? 'text-amber-800' : 'text-slate-700'}`}>
                          {z.calc.effectiveGapIn}&quot; ({z.calc.numGaps})
                        </td>
                        <td className="px-3 py-1.5 font-mono-tabular text-slate-600">
                          N {z.northSpaceFt.toFixed(1)}' · S {z.southSpaceFt.toFixed(1)}' · E {z.eastSpaceFt.toFixed(1)}' · W {z.westSpaceFt.toFixed(1)}'
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* AI Design Advice Card */}
              {aiError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  {aiError}
                </div>
              )}
              {aiAdvice && (
                <div className="rounded-xl border border-emerald-200 bg-white p-3.5 text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-900">
                      <Sparkles className="h-3.5 w-3.5" />
                      {aiAdvice.source === 'ai' ? 'AI Preliminary Design Review' : 'Engineering Auto-Design Summary'}
                    </span>
                    <span className="text-[10.5px] text-slate-500">Preliminary — Final by Design Team</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-[11.5px] text-slate-700">
                    <div><strong>Layout:</strong> {aiAdvice.summary}</div>
                    <div><strong>Equal Gap:</strong> {aiAdvice.equalGapAdvice}</div>
                    <div><strong>Stringing:</strong> {aiAdvice.stringingHint}</div>
                    <div><strong>Inverter Sizing:</strong> {aiAdvice.inverterSuggestion}</div>
                    <div><strong>Panel Comparison:</strong> {aiAdvice.panelRecommendation}</div>
                    <div><strong>Approval / Roof Note:</strong> {aiAdvice.approvalNote}</div>
                  </div>
                  <div className="border-t border-slate-100 pt-1.5 text-[10.5px] text-slate-500">
                    {aiAdvice.disclaimer}
                  </div>
                </div>
              )}

              {/* Preset Comparison Bar */}
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-[11px]">
                <span className="font-semibold text-slate-700">Compare Panel Size (this building):</span>
                {presetComparisons.map((c) => (
                  <span key={c.preset.id} className="font-mono-tabular text-slate-700">
                    <strong className={c.preset.panel_watt === assumptions.panel_watt ? 'text-emerald-800' : 'text-slate-900'}>
                      {c.preset.panel_watt}W:
                    </strong>{' '}
                    {formatBDNumber(c.panels)} pcs ({c.kwp.toFixed(1)} kWp)
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </SafeModalBackdrop>
  );
};
