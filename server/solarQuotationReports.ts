import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  VerticalAlign,
  WidthType,
} from 'docx';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type {
  SolarQuotation,
  SolarQuotationCompanySnapshot,
  SolarQuotationLineItem,
  SolarQuotationOption,
  SolarQuotationOptionalItem,
  SolarQuotationPackage,
  SolarQuotationTerms,
} from '../src/types/office.ts';
import {
  computeQuotationSummary,
  formatBDNumber,
  formatBDT,
  formatUSD,
  safeParseJson,
} from '../src/lib/solarQuotation.ts';

const NAVY = '1B365D';
const LIGHT_NAVY = 'EAF0F6';
const SUB_BG = 'F4F6F9';
const BORDER_COLOR = 'CBD5E1';
const TEXT_DARK = '0F172A';
const TEXT_MUTED = '475569';

const thinBorder = { style: BorderStyle.SINGLE, size: 4, color: BORDER_COLOR };
const allBorders = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

function mmToTwips(mm: number): number {
  return Math.round(Math.max(10, Math.min(80, Number(mm) || 25)) * 56.6929);
}

function mmToPt(mm: number): number {
  return Math.max(28, Math.min(220, Number(mm) || 25)) * 2.83465;
}

function cell(
  text: string,
  opts?: {
    bold?: boolean;
    size?: number;
    color?: string;
    bg?: string;
    align?: (typeof AlignmentType)[keyof typeof AlignmentType];
    colSpan?: number;
    widthPct?: number;
  }
): TableCell {
  return new TableCell({
    columnSpan: opts?.colSpan,
    width: opts?.widthPct ? { size: opts.widthPct, type: WidthType.PERCENTAGE } : undefined,
    shading: opts?.bg ? { type: ShadingType.CLEAR, fill: opts.bg, color: 'auto' } : undefined,
    borders: allBorders,
    verticalAlign: VerticalAlign.CENTER,
    margins: { top: 75, bottom: 75, left: 100, right: 100 },
    children: [
      new Paragraph({
        alignment: opts?.align ?? AlignmentType.LEFT,
        spacing: { after: 0, before: 0 },
        children: [
          new TextRun({
            text: text || '',
            bold: opts?.bold ?? false,
            size: opts?.size ?? 17,
            color: opts?.color ?? TEXT_DARK,
            font: 'Calibri',
          }),
        ],
      }),
    ],
  });
}

function sectionBanner(text: string): Table {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [
      new TableRow({
        children: [
          new TableCell({
            shading: { type: ShadingType.CLEAR, fill: NAVY, color: 'auto' },
            borders: allBorders,
            margins: { top: 80, bottom: 80, left: 130, right: 130 },
            children: [
              new Paragraph({
                spacing: { after: 0 },
                children: [new TextRun({ text, bold: true, size: 20, color: 'FFFFFF', font: 'Calibri' })],
              }),
            ],
          }),
        ],
      }),
    ],
  });
}

function qtyDisplay(item: SolarQuotationLineItem): string {
  if (item.price_flag === 'at_actual') return 'At Actual';
  if (item.price_flag === 'client_scope') return 'Client Scope';
  if (item.price_flag === 'as_required') return 'As required';
  if (item.price_flag === 'per_package') return String(item.qty ?? 1);
  return item.qty !== null && item.qty !== undefined ? formatBDNumber(Number(item.qty), Number.isInteger(Number(item.qty)) ? 0 : 2) : '-';
}

function unitPriceDisplay(item: SolarQuotationLineItem, currency: 'BDT' | 'USD'): string {
  if (item.price_flag === 'client_scope') return 'Client Scope';
  if (item.price_flag === 'at_actual') return 'At Actual';
  if (item.price_flag === 'as_required') return '-';
  if (item.price_flag === 'per_package') return 'As per pkg';
  const n = Number(item.unit_price ?? 0);
  return currency === 'USD'
    ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : formatBDNumber(n, Number.isInteger(n) ? 0 : 2);
}

function lineTotalDisplay(item: SolarQuotationLineItem, currency: 'BDT' | 'USD'): string {
  if (item.price_flag === 'client_scope') return 'Client Scope';
  if (item.price_flag === 'at_actual') return 'At Actual';
  if (item.price_flag === 'as_required') return '-';
  if (item.price_flag === 'per_package') return 'As per selected package';
  const qty = Number(item.qty ?? 0);
  const price = Number(item.unit_price ?? 0);
  const tot = qty * price;
  return currency === 'USD'
    ? tot.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : formatBDNumber(Math.round(tot), 0);
}

function p(text: string, opts?: { bold?: boolean; italic?: boolean; size?: number; color?: string; spaceAfter?: number; spaceBefore?: number; align?: (typeof AlignmentType)[keyof typeof AlignmentType] }): Paragraph {
  return new Paragraph({
    alignment: opts?.align ?? AlignmentType.LEFT,
    spacing: { before: opts?.spaceBefore ?? 0, after: opts?.spaceAfter ?? 80 },
    children: [
      new TextRun({
        text: text || '',
        bold: opts?.bold ?? false,
        italics: opts?.italic ?? false,
        size: opts?.size ?? 18,
        color: opts?.color ?? TEXT_DARK,
        font: 'Calibri',
      }),
    ],
  });
}

function buildItemsTableDocx(items: SolarQuotationLineItem[], currency: 'BDT' | 'USD', subtotalLabel?: string, subtotalText?: string, showRemarks = false): Table {
  const headerCells = showRemarks
    ? [
        cell('SL', { bold: true, bg: LIGHT_NAVY, align: AlignmentType.CENTER, widthPct: 5 }),
        cell('Description of Items', { bold: true, bg: LIGHT_NAVY, widthPct: 33 }),
        cell('Brand / Origin', { bold: true, bg: LIGHT_NAVY, widthPct: 16 }),
        cell('Qty', { bold: true, bg: LIGHT_NAVY, align: AlignmentType.CENTER, widthPct: 10 }),
        cell('Unit', { bold: true, bg: LIGHT_NAVY, align: AlignmentType.CENTER, widthPct: 8 }),
        cell('Warranty / Remarks', { bold: true, bg: LIGHT_NAVY, align: AlignmentType.CENTER, widthPct: 28 }),
      ]
    : [
        cell('SL', { bold: true, bg: LIGHT_NAVY, align: AlignmentType.CENTER, widthPct: 5 }),
        cell('Description of Items', { bold: true, bg: LIGHT_NAVY, widthPct: 31 }),
        cell('Brand / Origin', { bold: true, bg: LIGHT_NAVY, widthPct: 14 }),
        cell('Warranty', { bold: true, bg: LIGHT_NAVY, align: AlignmentType.CENTER, widthPct: 10 }),
        cell('Qty', { bold: true, bg: LIGHT_NAVY, align: AlignmentType.CENTER, widthPct: 9 }),
        cell('Unit', { bold: true, bg: LIGHT_NAVY, align: AlignmentType.CENTER, widthPct: 7 }),
        cell(`Unit Price (${currency})`, { bold: true, bg: LIGHT_NAVY, align: AlignmentType.RIGHT, widthPct: 12 }),
        cell(`Total Price (${currency})`, { bold: true, bg: LIGHT_NAVY, align: AlignmentType.RIGHT, widthPct: 12 }),
      ];

  const rows: TableRow[] = [new TableRow({ tableHeader: true, children: headerCells })];

  items.forEach((it, idx) => {
    const desc = it.spec ? `${it.description}\n${it.spec}` : it.description;
    if (showRemarks) {
      rows.push(
        new TableRow({
          children: [
            cell(String(idx + 1), { align: AlignmentType.CENTER }),
            cell(desc),
            cell(it.brand_origin || '-'),
            cell(qtyDisplay(it), { align: AlignmentType.CENTER }),
            cell(it.unit || '-', { align: AlignmentType.CENTER }),
            cell(it.price_flag === 'client_scope' ? 'Client Scope' : it.price_flag === 'per_package' ? 'As per selected package' : it.warranty || it.remarks || '-', {
              align: AlignmentType.CENTER,
            }),
          ],
        })
      );
    } else {
      rows.push(
        new TableRow({
          children: [
            cell(String(idx + 1), { align: AlignmentType.CENTER }),
            cell(desc),
            cell(it.brand_origin || '-'),
            cell(it.warranty || '-', { align: AlignmentType.CENTER }),
            cell(qtyDisplay(it), { align: AlignmentType.CENTER }),
            cell(it.unit || '-', { align: AlignmentType.CENTER }),
            cell(unitPriceDisplay(it, currency), { align: AlignmentType.RIGHT }),
            cell(lineTotalDisplay(it, currency), { align: AlignmentType.RIGHT }),
          ],
        })
      );
    }
  });

  if (!showRemarks && subtotalLabel && subtotalText) {
    rows.push(
      new TableRow({
        children: [
          cell(subtotalLabel, { bold: true, bg: SUB_BG, align: AlignmentType.RIGHT, colSpan: 7 }),
          cell(subtotalText, { bold: true, bg: SUB_BG, align: AlignmentType.RIGHT }),
        ],
      })
    );
  }

  return new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows });
}

export async function generateSolarQuotationDocx(quotation: SolarQuotation): Promise<Buffer> {
  const company = safeParseJson<SolarQuotationCompanySnapshot>(quotation.company_snapshot_json, {
    company_id: null, name: '', company_type: '', address: '', phone: '', email: '', tin: '', bin: '',
    signatory_name: '', signatory_designation: 'Authorized Signatory', signatory_cell: '',
  });
  const options = safeParseJson<SolarQuotationOption[]>(quotation.options_json, []);
  const packages = safeParseJson<SolarQuotationPackage[]>(quotation.packages_json, []);
  const optionalItems = safeParseJson<SolarQuotationOptionalItem[]>(quotation.optional_items_json, []);
  const terms = safeParseJson<SolarQuotationTerms>(quotation.terms_json, {} as SolarQuotationTerms);

  const summary = computeQuotationSummary({
    mode: quotation.mode,
    capacityKwp: quotation.capacity_kwp,
    fxRateUsdBdt: quotation.fx_rate_usd_bdt,
    govtDutyPct: quotation.govt_duty_pct,
    commercialDutyPct: quotation.commercial_duty_pct,
    taxMode: quotation.tax_mode,
    equipmentVatPct: quotation.equipment_vat_pct,
    serviceVatPct: quotation.service_vat_pct,
    aitPct: quotation.ait_pct,
    options,
    packages,
    optionalItems,
    paymentLocalMilestones: terms.payment_local_milestones,
  });

  const taxLabel =
    quotation.tax_mode === 'inclusive'
      ? 'Incl. VAT & AIT'
      : quotation.tax_mode === 'custom'
        ? 'Incl. Custom VAT/AIT'
        : 'Excl. VAT & AIT';

  const children: Array<Paragraph | Table> = [];

  // Optional text header (OFF by default when using pre-printed letterhead spacer)
  if (quotation.export_show_company_header && company.name) {
    children.push(p(company.name.toUpperCase(), { bold: true, size: 28, color: NAVY, spaceAfter: 30, align: AlignmentType.CENTER }));
    const metaLine = [company.address, company.phone ? `Tel: ${company.phone}` : '', company.email ? `Email: ${company.email}` : '']
      .filter(Boolean)
      .join(' | ');
    if (metaLine) {
      children.push(p(metaLine, { size: 15, color: TEXT_MUTED, spaceAfter: 100, align: AlignmentType.CENTER }));
    }
  }

  // Ref / Date row
  const revLabel = quotation.revision_no > 0 ? ` (Rev ${quotation.revision_no})` : '';
  children.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              width: { size: 65, type: WidthType.PERCENTAGE },
              borders: { top: { style: BorderStyle.NONE }, bottom: { style: BorderStyle.NONE }, left: { style: BorderStyle.NONE }, right: { style: BorderStyle.NONE } },
              children: [p(`Ref: ${quotation.ref_no}${revLabel}`, { bold: true, size: 18, spaceAfter: 0 })],
            }),
            new TableCell({
              width: { size: 35, type: WidthType.PERCENTAGE },
              borders: { top: { style: BorderStyle.NONE }, bottom: { style: BorderStyle.NONE }, left: { style: BorderStyle.NONE }, right: { style: BorderStyle.NONE } },
              children: [p(`Date: ${quotation.quote_date}`, { bold: true, size: 18, spaceAfter: 0, align: AlignmentType.RIGHT })],
            }),
          ],
        }),
      ],
    })
  );

  children.push(p('To,', { spaceBefore: 120, spaceAfter: 30 }));
  if (quotation.client_designation) children.push(p(quotation.client_designation, { bold: true, spaceAfter: 20 }));
  if (quotation.client_org) children.push(p(quotation.client_org, { bold: true, spaceAfter: 20 }));
  if (quotation.client_name && quotation.client_name !== quotation.client_org) children.push(p(quotation.client_name, { spaceAfter: 20 }));
  if (quotation.client_address) children.push(p(quotation.client_address, { spaceAfter: 40 }));
  if (quotation.project_address) children.push(p(`Project Address: ${quotation.project_address}`, { size: 17, color: TEXT_MUTED, spaceAfter: 80 }));

  children.push(p(`Sub: ${quotation.subject}`, { bold: true, size: 19, color: NAVY, spaceBefore: 80, spaceAfter: 80 }));
  children.push(p('Dear Sir,', { spaceAfter: 50 }));
  children.push(p(quotation.intro_text || 'We are pleased to submit our technical and commercial quotation as per your requirement.', { spaceAfter: 120 }));

  // MODE 2: Local Turnkey Package Comparison
  if (quotation.mode === 'local_packages') {
    children.push(p('1. Price Summary', { bold: true, size: 20, color: NAVY, spaceBefore: 60, spaceAfter: 60 }));
    const pkgRows: TableRow[] = [
      new TableRow({
        tableHeader: true,
        children: [
          cell('Package', { bold: true, bg: NAVY, color: 'FFFFFF', widthPct: 18 }),
          cell('Structure + Civil Work', { bold: true, bg: NAVY, color: 'FFFFFF', widthPct: 28 }),
          cell('Rate (BDT/Wp)', { bold: true, bg: NAVY, color: 'FFFFFF', align: AlignmentType.CENTER, widthPct: 16 }),
          cell('Capacity', { bold: true, bg: NAVY, color: 'FFFFFF', align: AlignmentType.CENTER, widthPct: 18 }),
          cell(`Total Price (BDT) (${taxLabel})`, { bold: true, bg: NAVY, color: 'FFFFFF', align: AlignmentType.RIGHT, widthPct: 20 }),
        ],
      }),
    ];
    for (const row of summary.packageRows) {
      pkgRows.push(
        new TableRow({
          children: [
            cell(row.code, { bold: true }),
            cell(row.name),
            cell(formatBDNumber(row.rateBdtPerWp, Number.isInteger(row.rateBdtPerWp) ? 0 : 2), { align: AlignmentType.CENTER }),
            cell(`${formatBDNumber(row.capacityKwp, 0)} kWp (${formatBDNumber(row.capacityWp, 0)} Wp)`, { align: AlignmentType.CENTER }),
            cell(formatBDNumber(row.grandTotalBdt, 0), { bold: true, align: AlignmentType.RIGHT }),
          ],
        })
      );
    }
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: pkgRows }));
    const wordsSummary = summary.packageRows.map((r) => `${r.code} — ${r.words}`).join('  |  ');
    children.push(p(`Amount in words: ${wordsSummary}`, { italic: true, size: 16, spaceBefore: 60, spaceAfter: 100 }));

    children.push(p('2. Scope of Supply', { bold: true, size: 20, color: NAVY, spaceBefore: 80, spaceAfter: 60 }));
    if (options[0]) {
      children.push(buildItemsTableDocx(options[0].items, 'BDT', undefined, undefined, true));
    }
  } else {
    // MODE 1 (Foreign + Local) & MODE 3 (Multi-Option Comparison)
    options.forEach((opt, optIdx) => {
      const calc = summary.optionTotals[optIdx];
      if (!calc) return;
      children.push(sectionBanner(`${opt.code} — ${opt.title}`));
      if (opt.subtitle) {
        children.push(p(opt.subtitle, { italic: true, size: 16, color: TEXT_MUTED, spaceBefore: 50, spaceAfter: 70 }));
      }

      // Price Summary Matrix for single foreign+local mode at the top
      if (quotation.mode === 'foreign_local' && optIdx === 0 && calc.includeForeign) {
        const dualRows: TableRow[] = [
          new TableRow({
            tableHeader: true,
            children: [
              cell('Price Summary', { bold: true, bg: LIGHT_NAVY, widthPct: 44 }),
              cell(`If Govt. Duty @${quotation.govt_duty_pct}%`, { bold: true, bg: LIGHT_NAVY, align: AlignmentType.RIGHT, widthPct: 28 }),
              cell(`If Business Duty @${quotation.commercial_duty_pct}%`, { bold: true, bg: LIGHT_NAVY, align: AlignmentType.RIGHT, widthPct: 28 }),
            ],
          }),
          new TableRow({
            children: [
              cell('Foreign Part — Total USD Payment'),
              cell(`${formatUSD(calc.foreignTotalUsd)} / ${formatBDT(calc.foreignTotalBdt)}`, { align: AlignmentType.RIGHT }),
              cell(`${formatUSD(calc.foreignTotalUsd)} / ${formatBDT(calc.foreignTotalBdt)}`, { align: AlignmentType.RIGHT }),
            ],
          }),
          new TableRow({
            children: [
              cell('Dutiable Value (Equipment + Freight)'),
              cell(`${formatUSD(calc.foreignDutiableUsd)} / ${formatBDT(calc.foreignDutiableBdt)}`, { align: AlignmentType.RIGHT }),
              cell(`${formatUSD(calc.foreignDutiableUsd)} / ${formatBDT(calc.foreignDutiableBdt)}`, { align: AlignmentType.RIGHT }),
            ],
          }),
          new TableRow({
            children: [
              cell('Custom Duty & Tax (on Dutiable Value ONLY)'),
              cell(formatBDT(calc.govtDutyBdt), { align: AlignmentType.RIGHT }),
              cell(formatBDT(calc.commercialDutyBdt), { align: AlignmentType.RIGHT }),
            ],
          }),
          new TableRow({
            children: [
              cell('Local Part (BDT)'),
              cell(formatBDT(calc.localTotalBdt), { align: AlignmentType.RIGHT }),
              cell(formatBDT(calc.localTotalBdt), { align: AlignmentType.RIGHT }),
            ],
          }),
        ];
        if (quotation.tax_mode === 'custom') {
          dualRows.push(
            new TableRow({
              children: [
                cell(`VAT & AIT (Eq ${quotation.equipment_vat_pct}% / Srv ${quotation.service_vat_pct}% / AIT ${quotation.ait_pct}%)`),
                cell(formatBDT(calc.taxGovt.totalTaxBdt), { align: AlignmentType.RIGHT }),
                cell(formatBDT(calc.taxCommercial.totalTaxBdt), { align: AlignmentType.RIGHT }),
              ],
            })
          );
        }
        dualRows.push(
          new TableRow({
            children: [
              cell(`GRAND TOTAL (${taxLabel})`, { bold: true, bg: SUB_BG }),
              cell(formatBDT(calc.grandTotalGovtBdt), { bold: true, bg: SUB_BG, align: AlignmentType.RIGHT }),
              cell(formatBDT(calc.grandTotalCommercialBdt), { bold: true, bg: SUB_BG, align: AlignmentType.RIGHT }),
            ],
          })
        );
        children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: dualRows }));
        children.push(p(`In Words (Govt. Duty @${quotation.govt_duty_pct}%): ${calc.wordsGovt}`, { italic: true, size: 16, spaceBefore: 60, spaceAfter: 30 }));
        children.push(p(`In Words (Business Duty @${quotation.commercial_duty_pct}%): ${calc.wordsCommercial}`, { italic: true, size: 16, spaceAfter: 90 }));
      }

      const dutiableItems = opt.items.filter((i) => i.part === 'foreign_dutiable');
      const serviceItems = opt.items.filter((i) => i.part === 'foreign_service');
      const localItems = opt.items.filter((i) => i.part === 'local');

      if (calc.includeForeign && (dutiableItems.length > 0 || serviceItems.length > 0)) {
        children.push(p('A. Foreign Part (Price in USD)', { bold: true, size: 18, color: NAVY, spaceBefore: 80, spaceAfter: 40 }));
        if (dutiableItems.length > 0) {
          children.push(
            buildItemsTableDocx(
              dutiableItems,
              'USD',
              'Total Foreign Part (USD) — Dutiable Value (Equipment + Freight) — L/C Amount',
              formatUSD(calc.foreignDutiableUsd)
            )
          );
        }
        if (serviceItems.length > 0) {
          children.push(p('Non-Dutiable Foreign Service:', { bold: true, size: 16, color: TEXT_MUTED, spaceBefore: 60, spaceAfter: 30 }));
          children.push(
            buildItemsTableDocx(
              serviceItems,
              'USD',
              'Total Foreign Part Payment (USD, incl. Installation Service)',
              formatUSD(calc.foreignTotalUsd)
            )
          );
        }
        children.push(
          p(
            `Foreign Part in BDT equivalent @ 1 USD = BDT ${quotation.fx_rate_usd_bdt.toFixed(2)} (indicative): ${formatBDT(calc.foreignTotalBdt)}. Customs duty is assessed ONLY on Dutiable Value (${formatUSD(calc.foreignDutiableUsd)} = ${formatBDT(calc.foreignDutiableBdt)}).`,
            { italic: true, size: 15, color: TEXT_MUTED, spaceBefore: 40, spaceAfter: 80 }
          )
        );
      }

      if (localItems.length > 0) {
        const label = calc.includeForeign ? 'B. Local Part (Price in BDT)' : 'Scope of Supply (Price in BDT)';
        children.push(p(label, { bold: true, size: 18, color: NAVY, spaceBefore: 60, spaceAfter: 40 }));
        children.push(buildItemsTableDocx(localItems, 'BDT', 'Total Local Part (BDT)', formatBDT(calc.localTotalBdt)));
      }

      if (calc.includeForeign && quotation.mode === 'multi_option') {
        children.push(p('C. Import Duty & Tax (on Dutiable Value ONLY)', { bold: true, size: 18, color: NAVY, spaceBefore: 70, spaceAfter: 40 }));
        children.push(
          new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({
                children: [
                  cell(`If cleared under Govt./Project Duty-Exempted scheme @${quotation.govt_duty_pct}%:`, { widthPct: 74 }),
                  cell(formatBDT(calc.govtDutyBdt), { bold: true, align: AlignmentType.RIGHT, widthPct: 26 }),
                ],
              }),
              new TableRow({
                children: [
                  cell(`If cleared under regular Commercial (Business) import @${quotation.commercial_duty_pct}%:`, { widthPct: 74 }),
                  cell(formatBDT(calc.commercialDutyBdt), { bold: true, align: AlignmentType.RIGHT, widthPct: 26 }),
                ],
              }),
            ],
          })
        );
        children.push(
          p(`GRAND TOTAL (Govt. Duty @${quotation.govt_duty_pct}%) — ${opt.code} (${taxLabel}): ${formatBDT(calc.grandTotalGovtBdt)}`, {
            bold: true, size: 18, color: NAVY, spaceBefore: 70, spaceAfter: 20,
          })
        );
        children.push(p(`In Words: ${calc.wordsGovt}`, { italic: true, size: 15, spaceAfter: 30 }));
        children.push(
          p(`GRAND TOTAL (Business Duty @${quotation.commercial_duty_pct}%) — ${opt.code} (${taxLabel}): ${formatBDT(calc.grandTotalCommercialBdt)}`, {
            bold: true, size: 18, color: NAVY, spaceAfter: 20,
          })
        );
        children.push(p(`In Words: ${calc.wordsCommercial}`, { italic: true, size: 15, spaceAfter: 40 }));
      } else if (!calc.includeForeign) {
        children.push(
          p(`GRAND TOTAL — ${opt.code} (${taxLabel}): ${formatBDT(calc.grandTotalGovtBdt)}`, {
            bold: true, size: 18, color: NAVY, spaceBefore: 70, spaceAfter: 20,
          })
        );
        children.push(p(`In Words: ${calc.wordsGovt}`, { italic: true, size: 15, spaceAfter: 40 }));
      }

      if (calc.pvCapacityKwp > 0) {
        const capStr = calc.includeForeign
          ? `@ Govt. Duty (${quotation.govt_duty_pct}%): ${formatBDT(Math.round(calc.costPerKwGovtBdt))}/kW | BDT ${calc.costPerWattGovtBdt.toFixed(2)}/W   •   @ Business Duty (${quotation.commercial_duty_pct}%): ${formatBDT(Math.round(calc.costPerKwCommercialBdt))}/kW | BDT ${calc.costPerWattCommercialBdt.toFixed(2)}/W`
          : `${formatBDT(Math.round(calc.costPerKwGovtBdt))}/kW | BDT ${calc.costPerWattGovtBdt.toFixed(2)}/W`;
        children.push(p(`Cost per kW / per Watt (${calc.pvCapacityKwp} kWp): ${capStr}`, { bold: true, size: 16, color: TEXT_MUTED, spaceAfter: 140 }));
      }
    });
  }

  // Optional / If Required Box (Pre-site-visit assumptions)
  if (optionalItems.length > 0) {
    children.push(p('Optional / If Required Items (Excluded from Base Total)', { bold: true, size: 19, color: NAVY, spaceBefore: 120, spaceAfter: 30 }));
    children.push(
      p(
        'Subject to verification during physical site visit. These items will be supplied/billed separately only if not already available at site or required for safety/compliance.',
        { italic: true, size: 15, color: TEXT_MUTED, spaceAfter: 60 }
      )
    );
    const optRows: TableRow[] = [
      new TableRow({
        tableHeader: true,
        children: [
          cell('SL', { bold: true, bg: LIGHT_NAVY, align: AlignmentType.CENTER, widthPct: 5 }),
          cell('Category / Item', { bold: true, bg: LIGHT_NAVY, widthPct: 37 }),
          cell('Brand / Origin', { bold: true, bg: LIGHT_NAVY, widthPct: 16 }),
          cell('Qty', { bold: true, bg: LIGHT_NAVY, align: AlignmentType.CENTER, widthPct: 9 }),
          cell('Unit', { bold: true, bg: LIGHT_NAVY, align: AlignmentType.CENTER, widthPct: 8 }),
          cell('Est. Unit Price', { bold: true, bg: LIGHT_NAVY, align: AlignmentType.RIGHT, widthPct: 13 }),
          cell('Remarks', { bold: true, bg: LIGHT_NAVY, widthPct: 12 }),
        ],
      }),
    ];
    optionalItems.forEach((it, idx) => {
      const rateStr =
        it.price_flag === 'at_actual'
          ? 'At Actual'
          : it.price_flag === 'client_scope'
            ? 'Client Scope'
            : it.unit_price
              ? `${it.currency} ${formatBDNumber(it.unit_price, it.currency === 'USD' ? 2 : 0)}`
              : 'At Actual';
      optRows.push(
        new TableRow({
          children: [
            cell(String(idx + 1), { align: AlignmentType.CENTER }),
            cell(`${it.category ? `[${it.category}] ` : ''}${it.description}`),
            cell(it.brand_origin || '-'),
            cell(it.qty ? String(it.qty) : 'As req.', { align: AlignmentType.CENTER }),
            cell(it.unit || '-', { align: AlignmentType.CENTER }),
            cell(rateStr, { align: AlignmentType.RIGHT }),
            cell(it.remarks || '-'),
          ],
        })
      );
    });
    children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: optRows }));
    if (summary.optionalSubtotalBdt > 0) {
      children.push(p(`Estimated Optional Subtotal (if all priced items are required): ${formatBDT(summary.optionalSubtotalBdt)}`, { italic: true, size: 15, spaceBefore: 40, spaceAfter: 80 }));
    }
  }

  // Note about SRO & FX
  children.push(
    p(
      `Reference Note: FX indicator 1 USD = BDT ${quotation.fx_rate_usd_bdt.toFixed(2)}. Tax/Duty Reference: ${quotation.sro_ref_no || 'Prevailing NBR SRO'}. Local BDT prices remain fixed.`,
      { italic: true, size: 15, color: TEXT_MUTED, spaceBefore: 100, spaceAfter: 120 }
    )
  );

  // Structured 13-Clause Terms & Conditions
  children.push(p('TERMS & CONDITIONS', { bold: true, size: 20, color: NAVY, spaceBefore: 120, spaceAfter: 60 }));
  const tcLines: Array<[string, string]> = [
    ['1. Validity:', `This quotation is valid for ${terms.validity_days || 15} days from the date of issue. ${terms.validity_note || ''}`],
    ['2. Work Duration:', terms.work_duration_text || ''],
    ['3. Delivery / Lead Time:', `${terms.delivery_foreign_text ? `Foreign Part: ${terms.delivery_foreign_text} ` : ''}Local Part: ${terms.delivery_local_text || ''} ${terms.delivery_force_note || ''}`],
    ['4. Taxes:', terms.taxes_clause || ''],
    ['5. Currency:', terms.currency_clause || ''],
    ['6. Scope & Billing:', terms.scope_billing_clause || ''],
    ['7. Client’s Responsibility:', terms.client_responsibility_clause || ''],
    ['8. Force Majeure:', terms.force_majeure_clause || ''],
    ['9. Governing Law & Dispute Resolution:', terms.governing_law_clause || ''],
    ['10. Training:', terms.training_clause || ''],
    [
      '11. Payment:',
      [
        terms.payment_foreign_text ? `Foreign Part: ${terms.payment_foreign_text}` : '',
        `Local Part: ${(terms.payment_local_milestones || []).map((m) => `${m.pct}% ${m.label}`).join('; ')}.`,
      ]
        .filter(Boolean)
        .join(' '),
    ],
    [
      '12. Warranty:',
      [
        terms.warranty_inverter_years ? `Inverter — ${terms.warranty_inverter_years} Years.` : '',
        terms.warranty_battery_years ? `Battery Bank — ${terms.warranty_battery_years} Years.` : '',
        terms.warranty_panel_years ? `Solar Panel — ${terms.warranty_panel_years} Years (performance).` : '',
        terms.warranty_extra_text || '',
        (terms.warranty_void_conditions || []).length > 0
          ? `Warranty void conditions: ${(terms.warranty_void_conditions || []).map((c, i) => `(${i + 1}) ${c}`).join(' ')}`
          : '',
      ]
        .filter(Boolean)
        .join(' '),
    ],
    ['13. After-Sales Service:', terms.after_sales_clause || ''],
  ];
  for (const [heading, body] of tcLines) {
    if (!body.trim()) continue;
    children.push(
      new Paragraph({
        spacing: { after: 60 },
        children: [
          new TextRun({ text: `${heading} `, bold: true, size: 17, font: 'Calibri', color: TEXT_DARK }),
          new TextRun({ text: body.trim(), size: 17, font: 'Calibri', color: TEXT_DARK }),
        ],
      })
    );
  }
  if (terms.extra_notes?.trim()) {
    children.push(p(`Additional Note: ${terms.extra_notes.trim()}`, { size: 17, spaceAfter: 100 }));
  }

  // Signatory
  children.push(p('We look forward to receiving your kind confirmation and work order.', { spaceBefore: 120, spaceAfter: 80 }));
  children.push(p('Thanking you,', { spaceAfter: 260 }));
  children.push(p(company.signatory_name || company.name || 'Authorized Signatory', { bold: true, size: 19, spaceAfter: 20 }));
  if (company.signatory_designation) children.push(p(company.signatory_designation, { size: 17, color: TEXT_MUTED, spaceAfter: 15 }));
  if (company.name) children.push(p(company.name, { size: 17, spaceAfter: 15 }));
  if (company.signatory_cell || company.phone) children.push(p(`Cell: ${company.signatory_cell || company.phone}`, { size: 16, color: TEXT_MUTED, spaceAfter: 0 }));

  const doc = new Document({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: mmToTwips(quotation.export_top_margin_mm || 38),
              bottom: mmToTwips(quotation.export_bottom_margin_mm || 24),
              left: 850,
              right: 850,
            },
          },
        },
        headers: {
          default: new Header({
            children: [new Paragraph({ children: [] })],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: `${quotation.export_footer_note || quotation.ref_no}  |  Page `,
                    size: 14,
                    color: TEXT_MUTED,
                    font: 'Calibri',
                  }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 14, color: TEXT_MUTED, font: 'Calibri' }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

// ---------- CORPORATE PDF EXPORT (pdf-lib, clean letterhead spacer margins) ----------

function wrapTextLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const safe = String(text || '').replace(/[^\x20-\x7E]/g, ' ');
  const words = safe.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let line = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${line} ${words[i]}`;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      line = candidate;
    } else {
      lines.push(line);
      line = words[i];
    }
  }
  lines.push(line);
  return lines;
}

export async function generateSolarQuotationPdf(quotation: SolarQuotation): Promise<Buffer> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const topMargin = mmToPt(quotation.export_top_margin_mm || 38);
  const bottomMargin = mmToPt(quotation.export_bottom_margin_mm || 24);
  const marginX = 42;
  const contentWidth = pageWidth - marginX * 2;
  const navy = rgb(0.106, 0.212, 0.365);
  const slate = rgb(0.28, 0.33, 0.41);
  const dark = rgb(0.06, 0.09, 0.16);
  const lightBg = rgb(0.92, 0.94, 0.96);
  const borderColor = rgb(0.8, 0.84, 0.88);

  const pages: PDFPage[] = [];
  let page = pdf.addPage([pageWidth, pageHeight]);
  pages.push(page);
  let y = pageHeight - topMargin;

  const ensureSpace = (needed: number) => {
    if (y - needed < bottomMargin + 16) {
      page = pdf.addPage([pageWidth, pageHeight]);
      pages.push(page);
      y = pageHeight - topMargin;
    }
  };

  const drawText = (text: string, x: number, size: number, f = font, color = dark, maxW = contentWidth) => {
    const lines = wrapTextLines(text, f, size, maxW);
    for (const ln of lines) {
      ensureSpace(size + 5);
      page.drawText(ln, { x, y: y - size, size, font: f, color });
      y -= size + 4;
    }
  };

  const drawRow = (cols: Array<{ text: string; width: number; align?: 'left' | 'right' | 'center' }>, f = font, size = 7.5, bg?: ReturnType<typeof rgb>) => {
    const rowH = 16;
    ensureSpace(rowH + 2);
    if (bg) {
      page.drawRectangle({ x: marginX, y: y - rowH, width: contentWidth, height: rowH, color: bg });
    }
    page.drawRectangle({ x: marginX, y: y - rowH, width: contentWidth, height: rowH, borderColor, borderWidth: 0.5 });
    let cx = marginX;
    for (const c of cols) {
      const clean = String(c.text || '').replace(/[^\x20-\x7E]/g, ' ').slice(0, 56);
      const tw = f.widthOfTextAtSize(clean, size);
      let tx = cx + 4;
      if (c.align === 'right') tx = cx + c.width - tw - 4;
      if (c.align === 'center') tx = cx + (c.width - tw) / 2;
      page.drawText(clean, { x: Math.max(cx + 2, tx), y: y - rowH + 5, size, font: f, color: bg === navy ? rgb(1, 1, 1) : dark });
      cx += c.width;
    }
    y -= rowH;
  };

  const company = safeParseJson<SolarQuotationCompanySnapshot>(quotation.company_snapshot_json, {
    company_id: null, name: '', company_type: '', address: '', phone: '', email: '', tin: '', bin: '',
    signatory_name: '', signatory_designation: 'Authorized Signatory', signatory_cell: '',
  });
  const options = safeParseJson<SolarQuotationOption[]>(quotation.options_json, []);
  const packages = safeParseJson<SolarQuotationPackage[]>(quotation.packages_json, []);
  const optionalItems = safeParseJson<SolarQuotationOptionalItem[]>(quotation.optional_items_json, []);
  const terms = safeParseJson<SolarQuotationTerms>(quotation.terms_json, {} as SolarQuotationTerms);

  const summary = computeQuotationSummary({
    mode: quotation.mode,
    capacityKwp: quotation.capacity_kwp,
    fxRateUsdBdt: quotation.fx_rate_usd_bdt,
    govtDutyPct: quotation.govt_duty_pct,
    commercialDutyPct: quotation.commercial_duty_pct,
    taxMode: quotation.tax_mode,
    equipmentVatPct: quotation.equipment_vat_pct,
    serviceVatPct: quotation.service_vat_pct,
    aitPct: quotation.ait_pct,
    options,
    packages,
    optionalItems,
    paymentLocalMilestones: terms.payment_local_milestones,
  });

  if (quotation.export_show_company_header && company.name) {
    drawText(company.name.toUpperCase(), marginX, 14, bold, navy);
    const meta = [company.address, company.phone, company.email].filter(Boolean).join(' | ');
    if (meta) drawText(meta, marginX, 8, font, slate);
    y -= 6;
  }

  const revLabel = quotation.revision_no > 0 ? ` (Rev ${quotation.revision_no})` : '';
  page.drawText(`Ref: ${quotation.ref_no}${revLabel}`.replace(/[^\x20-\x7E]/g, ' '), { x: marginX, y: y - 9, size: 9, font: bold, color: dark });
  const dateStr = `Date: ${quotation.quote_date}`;
  page.drawText(dateStr, { x: pageWidth - marginX - bold.widthOfTextAtSize(dateStr, 9), y: y - 9, size: 9, font: bold, color: dark });
  y -= 20;

  drawText('To,', marginX, 9);
  if (quotation.client_designation) drawText(quotation.client_designation, marginX, 9, bold);
  if (quotation.client_org) drawText(quotation.client_org, marginX, 9, bold);
  if (quotation.client_address) drawText(quotation.client_address, marginX, 8.5, font, slate);
  if (quotation.project_address) drawText(`Project Address: ${quotation.project_address}`, marginX, 8.5, font, slate);
  y -= 5;
  drawText(`Sub: ${quotation.subject}`, marginX, 9.5, bold, navy);
  y -= 3;
  drawText(quotation.intro_text || 'We are pleased to submit our quotation as per your requirement.', marginX, 8.5);
  y -= 6;

  if (quotation.mode === 'local_packages') {
    drawText('1. Price Summary', marginX, 10, bold, navy);
    drawRow([
      { text: 'Package', width: 90 },
      { text: 'Structure + Civil', width: 150 },
      { text: 'Rate (BDT/Wp)', width: 80, align: 'center' },
      { text: 'Capacity', width: 95, align: 'center' },
      { text: 'Total (BDT)', width: contentWidth - 415, align: 'right' },
    ], bold, 7.5, navy);
    for (const r of summary.packageRows) {
      drawRow([
        { text: r.code, width: 90 },
        { text: r.name, width: 150 },
        { text: String(r.rateBdtPerWp), width: 80, align: 'center' },
        { text: `${r.capacityKwp} kWp`, width: 95, align: 'center' },
        { text: formatBDNumber(r.grandTotalBdt, 0), width: contentWidth - 415, align: 'right' },
      ], font, 7.5);
    }
    y -= 6;
    drawText('2. Scope of Supply', marginX, 10, bold, navy);
    if (options[0]) {
      drawRow([
        { text: 'SL', width: 26, align: 'center' },
        { text: 'Description', width: 220 },
        { text: 'Brand/Origin', width: 95 },
        { text: 'Qty', width: 65, align: 'center' },
        { text: 'Remarks/Warranty', width: contentWidth - 406, align: 'center' },
      ], bold, 7.5, lightBg);
      options[0].items.forEach((it, idx) => {
        drawRow([
          { text: String(idx + 1), width: 26, align: 'center' },
          { text: it.description, width: 220 },
          { text: it.brand_origin || '-', width: 95 },
          { text: qtyDisplay(it), width: 65, align: 'center' },
          { text: it.price_flag === 'client_scope' ? 'Client Scope' : it.warranty || '-', width: contentWidth - 406, align: 'center' },
        ]);
      });
    }
  } else {
    options.forEach((opt, i) => {
      const calc = summary.optionTotals[i];
      if (!calc) return;
      y -= 4;
      ensureSpace(24);
      page.drawRectangle({ x: marginX, y: y - 16, width: contentWidth, height: 16, color: navy });
      page.drawText(`${opt.code} - ${opt.title}`.replace(/[^\x20-\x7E]/g, ' ').slice(0, 82), {
        x: marginX + 6, y: y - 11.5, size: 8.5, font: bold, color: rgb(1, 1, 1),
      });
      y -= 20;

      const drawItemSection = (label: string, items: SolarQuotationLineItem[], currency: 'BDT' | 'USD', totalLbl: string, totalVal: string) => {
        if (items.length === 0) return;
        drawText(label, marginX, 8.5, bold, navy);
        drawRow([
          { text: 'SL', width: 24, align: 'center' },
          { text: 'Description', width: 175 },
          { text: 'Brand', width: 72 },
          { text: 'War.', width: 42, align: 'center' },
          { text: 'Qty', width: 48, align: 'center' },
          { text: 'Unit', width: 32, align: 'center' },
          { text: `Rate (${currency})`, width: 58, align: 'right' },
          { text: `Total (${currency})`, width: contentWidth - 451, align: 'right' },
        ], bold, 7, lightBg);
        items.forEach((it, idx) => {
          drawRow([
            { text: String(idx + 1), width: 24, align: 'center' },
            { text: it.description, width: 175 },
            { text: it.brand_origin || '-', width: 72 },
            { text: it.warranty || '-', width: 42, align: 'center' },
            { text: qtyDisplay(it), width: 48, align: 'center' },
            { text: it.unit || '-', width: 32, align: 'center' },
            { text: unitPriceDisplay(it, currency), width: 58, align: 'right' },
            { text: lineTotalDisplay(it, currency), width: contentWidth - 451, align: 'right' },
          ], font, 7);
        });
        drawRow([
          { text: totalLbl, width: 451, align: 'right' },
          { text: totalVal, width: contentWidth - 451, align: 'right' },
        ], bold, 7.2, lightBg);
        y -= 4;
      };

      const dut = opt.items.filter((x) => x.part === 'foreign_dutiable');
      const srv = opt.items.filter((x) => x.part === 'foreign_service');
      const loc = opt.items.filter((x) => x.part === 'local');
      if (calc.includeForeign) {
        drawItemSection('A. Foreign Part - Dutiable (Equipment + Freight)', dut, 'USD', 'Dutiable Value (L/C Amount)', formatUSD(calc.foreignDutiableUsd));
        drawItemSection('A2. Foreign Part - Non-Dutiable Service', srv, 'USD', 'Total Foreign USD Payment', formatUSD(calc.foreignTotalUsd));
      }
      drawItemSection(calc.includeForeign ? 'B. Local Part (BDT)' : 'Scope of Supply (BDT)', loc, 'BDT', 'Total Local Part (BDT)', formatBDT(calc.localTotalBdt));

      if (calc.includeForeign) {
        drawText(`Govt. Duty @${quotation.govt_duty_pct}%: ${formatBDT(calc.govtDutyBdt)}   |   Business Duty @${quotation.commercial_duty_pct}%: ${formatBDT(calc.commercialDutyBdt)}`, marginX, 8, bold, slate);
        drawText(`GRAND TOTAL (Govt @${quotation.govt_duty_pct}%): ${formatBDT(calc.grandTotalGovtBdt)} (${calc.wordsGovt})`, marginX, 8.2, bold, navy);
        drawText(`GRAND TOTAL (Business @${quotation.commercial_duty_pct}%): ${formatBDT(calc.grandTotalCommercialBdt)} (${calc.wordsCommercial})`, marginX, 8.2, bold, navy);
      } else {
        drawText(`GRAND TOTAL: ${formatBDT(calc.grandTotalGovtBdt)} (${calc.wordsGovt})`, marginX, 8.5, bold, navy);
      }
      if (calc.pvCapacityKwp > 0) {
        drawText(`Cost/kW: ${formatBDT(Math.round(calc.costPerKwGovtBdt))} | Cost/W: BDT ${calc.costPerWattGovtBdt.toFixed(2)}`, marginX, 7.6, font, slate);
      }
      y -= 6;
    });
  }

  if (optionalItems.length > 0) {
    y -= 4;
    drawText('Optional / If Required Items (Excluded from Base Total - Subject to Site Visit)', marginX, 9, bold, navy);
    optionalItems.forEach((it, idx) => {
      drawText(`${idx + 1}. [${it.category}] ${it.description} (${it.qty || 'As req.'} ${it.unit}) - ${it.unit_price ? `${it.currency} ${it.unit_price}` : 'At Actual'} | ${it.remarks || ''}`, marginX + 6, 7.6);
    });
  }

  y -= 8;
  drawText('TERMS & CONDITIONS', marginX, 9.5, bold, navy);
  const tcItems = [
    `1. Validity: ${terms.validity_days || 15} days. ${terms.validity_note || ''}`,
    `2. Work Duration: ${terms.work_duration_text || ''}`,
    `3. Delivery: ${terms.delivery_local_text || ''}`,
    `4. Taxes: ${terms.taxes_clause || ''}`,
    `5. Currency: ${terms.currency_clause || ''}`,
    `6. Scope & Billing: ${terms.scope_billing_clause || ''}`,
    `7. Client Responsibility: ${terms.client_responsibility_clause || ''}`,
    `8. Force Majeure: ${terms.force_majeure_clause || ''}`,
    `9. Governing Law: ${terms.governing_law_clause || ''}`,
    `10. Training: ${terms.training_clause || ''}`,
    `11. Payment: ${(terms.payment_local_milestones || []).map((m) => `${m.pct}% ${m.label}`).join('; ')}.`,
    `12. Warranty: Inverter ${terms.warranty_inverter_years || 0}y, Battery ${terms.warranty_battery_years || 0}y, Panel ${terms.warranty_panel_years || 25}y.`,
    `13. After-Sales: ${terms.after_sales_clause || ''}`,
  ];
  for (const line of tcItems) drawText(line, marginX, 7.6, font, dark);

  y -= 18;
  ensureSpace(48);
  drawText('Thanking you,', marginX, 8.5);
  y -= 20;
  drawText(company.signatory_name || company.name || 'Authorized Signatory', marginX, 9, bold);
  if (company.signatory_designation) drawText(company.signatory_designation, marginX, 8, font, slate);
  if (company.signatory_cell || company.phone) drawText(`Cell: ${company.signatory_cell || company.phone}`, marginX, 8, font, slate);

  pages.forEach((pg, idx) => {
    const foot = `${quotation.export_footer_note || quotation.ref_no}  |  Page ${idx + 1} of ${pages.length}`.replace(/[^\x20-\x7E]/g, ' ');
    pg.drawText(foot, {
      x: (pageWidth - font.widthOfTextAtSize(foot, 7.5)) / 2,
      y: Math.max(12, bottomMargin / 2),
      size: 7.5,
      font,
      color: slate,
    });
  });

  return Buffer.from(await pdf.save());
}
