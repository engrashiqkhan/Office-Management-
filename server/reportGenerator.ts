import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from 'docx';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { formatCourtForumLabel, parseLegalSectionsJson } from '../src/data/bdLawsSections.ts';
import { formatDateDMY } from './workingDays.ts';
import { FILE_AUTHOR_FOOTER, FILE_AUTHOR_METADATA, FILE_AUTHOR_NAME } from './workspace.ts';

interface ProjectReportData {
  project: {
    project_code: string;
    title: string;
    category: string;
    client_name: string;
    client_contact: string;
    priority: string;
    due_date: string;
    status: string;
    lifecycle_stage?: string;
    has_multiple_sites: number;
    structure_finalized: number;
    team_roles_json: string;
    notes: string;
  };
  sites: Array<{ id: number; site_code: string; site_name: string; location: string; contact_person: string; contact_number: string }>;
  tasks: Array<{
    sequence_order: number;
    title: string;
    site_name?: string | null;
    assigned_to: string;
    assigned_contact: string;
    scheduled_date: string;
    status: string;
  }>;
  progressLogs: Array<{ log_date: string; task_title: string; note: string; outcome: string; logged_by: string }>;
}

interface CourtCaseReportData {
  courtCase: {
    ref_no: string;
    case_prefix?: string;
    case_no: string;
    case_year: number;
    court_level?: string;
    court_no: string;
    thana_name?: string;
    thana_case_no?: string;
    thana_case_date?: string;
    case_name: string;
    short_details?: string;
    represented_side: string;
    represented_party_names: string;
    docs_receipt_date?: string;
    entry_date: string;
    next_hearing_date: string;
    assigned_person: string;
    assigned_contact: string;
    counsel_type?: string;
    assistant_role?: string;
    assistant_name?: string;
    assistant_contact?: string;
    assistants_json?: string;
    legal_sections_json?: string;
    company_matter_steps_json?: string;
    status: string;
    lifecycle_stage?: string;
    notes: string;
  };
  parties: Array<{ role: string; party_name: string; contact_number: string; is_our_client: number }>;
  hearings: Array<{ hearing_date: string; task_update: string; next_hearing_date: string; is_backfilled: number }>;
  tasks: Array<{ category: string; title: string; status: string; due_date: string; assigned_to: string; contact_number: string }>;
  transfers?: Array<{
    transfer_date: string;
    from_court_level: string;
    from_court_no: string;
    from_case_no: string;
    to_court_level: string;
    to_court_no: string;
    to_case_no: string;
    reason: string;
  }>;
  higherRefs?: Array<{
    ref_type: string;
    higher_court_name: string;
    higher_case_no: string;
    filed_date: string;
    stay_status: string;
    judge_wait_dates: number;
    last_wait_date: string;
    notes: string;
  }>;
}

function cleanAscii(text: string): string {
  // Standard PDF Helvetica supports WinAnsi; strip non-WinAnsi chars cleanly if any
  return (text || '').replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ').replace(/\s+/g, ' ').trim();
}

function parseSupportContacts(courtCase: CourtCaseReportData['courtCase']): Array<{ role: string; name: string; contact: string }> {
  if (courtCase.assistants_json) {
    try {
      const parsed = JSON.parse(courtCase.assistants_json);
      if (Array.isArray(parsed)) {
        const clean = parsed
          .filter((x) => x && ((x.name && String(x.name).trim()) || (x.contact && String(x.contact).trim())))
          .map((x) => ({
            role: String(x.role || 'Assistant').trim(),
            name: String(x.name || '').trim(),
            contact: String(x.contact || '').trim(),
          }));
        if (clean.length > 0) return clean;
      }
    } catch {
      // ignore invalid JSON
    }
  }
  if (courtCase.assistant_name || courtCase.assistant_contact) {
    return [
      {
        role: (courtCase.assistant_role || 'Assistant').trim(),
        name: (courtCase.assistant_name || '').trim(),
        contact: (courtCase.assistant_contact || '').trim(),
      },
    ];
  }
  return [];
}

async function buildSimpleMultipagePdf(title: string, subtitle: string, lines: string[]): Promise<Buffer> {
  const doc = await PDFDocument.create();
  doc.setTitle(cleanAscii(title));
  doc.setAuthor(FILE_AUTHOR_METADATA);
  doc.setCreator('Office management');

  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);

  const pageW = 595.28; // A4
  const pageH = 841.89;
  const margin = 48;
  const maxWidth = pageW - margin * 2;

  let page = doc.addPage([pageW, pageH]);
  let y = pageH - margin;

  const drawHeader = () => {
    page.drawText('OFFICE MANAGEMENT', {
      x: margin,
      y,
      size: 10,
      font: fontBold,
      color: rgb(0.09, 0.35, 0.65),
    });
    const creditTxt = cleanAscii(FILE_AUTHOR_FOOTER);
    page.drawText(creditTxt, {
      x: pageW - margin - fontRegular.widthOfTextAtSize(creditTxt, 7.8),
      y,
      size: 7.8,
      font: fontRegular,
      color: rgb(0.4, 0.45, 0.52),
    });
    y -= 20;
    page.drawText(cleanAscii(title), {
      x: margin,
      y,
      size: 16,
      font: fontBold,
      color: rgb(0.06, 0.09, 0.16),
    });
    y -= 16;
    page.drawText(cleanAscii(subtitle), {
      x: margin,
      y,
      size: 9.5,
      font: fontRegular,
      color: rgb(0.35, 0.4, 0.48),
    });
    y -= 10;
    page.drawLine({
      start: { x: margin, y },
      end: { x: pageW - margin, y },
      thickness: 0.75,
      color: rgb(0.82, 0.85, 0.9),
    });
    y -= 18;
  };

  drawHeader();

  const wrapLine = (text: string, size: number, bold: boolean): string[] => {
    const f = bold ? fontBold : fontRegular;
    const words = cleanAscii(text).split(' ');
    const result: string[] = [];
    let current = '';
    for (const w of words) {
      const candidate = current ? `${current} ${w}` : w;
      if (f.widthOfTextAtSize(candidate, size) > maxWidth) {
        if (current) result.push(current);
        current = w;
      } else {
        current = candidate;
      }
    }
    if (current) result.push(current);
    return result.length ? result : [''];
  };

  for (const rawLine of lines) {
    const isHeading = rawLine.startsWith('## ');
    const display = isHeading ? rawLine.slice(3) : rawLine;
    const size = isHeading ? 11.5 : 9.5;
    const f = isHeading ? fontBold : fontRegular;
    const wrapped = wrapLine(display, size, isHeading);

    if (isHeading) y -= 6;

    for (const seg of wrapped) {
      if (y < margin + 28) {
        page = doc.addPage([pageW, pageH]);
        y = pageH - margin;
      }
      page.drawText(seg, {
        x: margin,
        y,
        size,
        font: f,
        color: isHeading ? rgb(0.09, 0.25, 0.48) : rgb(0.15, 0.2, 0.28),
      });
      y -= isHeading ? 16 : 13.5;
    }
  }

  return Buffer.from(await doc.save({ useObjectStreams: true }));
}

export async function generateProjectPdfReport(data: ProjectReportData): Promise<Buffer> {
  const { project, sites, tasks, progressLogs } = data;
  const generatedStr = formatDateDMY(new Date().toISOString().slice(0, 10));

  const combinedTasks = tasks.filter((t: any) => !t.site_name && t.task_scope !== 'site');
  const siteTasks = tasks.filter((t: any) => Boolean(t.site_name) || t.task_scope === 'site');

  const lines: string[] = [
    `## Project Overview`,
    `Reference Code: ${project.project_code} | Priority: ${project.priority} | Stage: ${(project.lifecycle_stage || project.status || 'in_progress').replace('_', ' ').toUpperCase()}`,
    `Client: ${project.client_name} (${project.client_contact || 'No contact'}) | Due Date: ${formatDateDMY(project.due_date) || 'Not set'}`,
    project.structure_finalized
      ? `Overall Completion (Structure Finalized): ${tasks.length ? Math.round((tasks.filter((t) => t.status === 'completed').length / tasks.length) * 100) : 0}%`
      : `Task-level percentages hidden until task structure is finalized.`,
  ];

  if (project.notes) {
    lines.push(`Notes: ${project.notes}`);
  }

  if (project.has_multiple_sites && sites.length > 0) {
    lines.push(`## Project Sites (${sites.length})`);
    for (const s of sites) {
      lines.push(`- ${s.site_code}: ${s.site_name} | ${s.location || '-'} | Contact: ${s.contact_person || '-'} (${s.contact_number || '-'})`);
    }
  }

  lines.push(`## Combined Project Tasks (${combinedTasks.length})`);
  if (combinedTasks.length === 0) {
    lines.push('No combined project tasks recorded yet.');
  } else {
    for (const t of combinedTasks) {
      lines.push(
        `${t.sequence_order}. ${t.title} — ${t.status} | Assignee: ${t.assigned_to || '-'} (${t.assigned_contact || '-'}) | Date: ${formatDateDMY(t.scheduled_date) || '-'}`
      );
    }
  }

  if (siteTasks.length > 0 || project.has_multiple_sites) {
    lines.push(`## Site-Specific Tasks (${siteTasks.length})`);
    if (siteTasks.length === 0) {
      lines.push('No site-specific tasks recorded yet.');
    } else {
      for (const t of siteTasks) {
        lines.push(
          `${t.sequence_order}. ${t.site_name || 'Site'} — ${t.title} (${t.status}) | Assignee: ${t.assigned_to || '-'} (${t.assigned_contact || '-'}) | Date: ${formatDateDMY(t.scheduled_date) || '-'}`
        );
      }
    }
  }

  const chronologicalLogs = [...progressLogs].sort((a, b) => a.log_date.localeCompare(b.log_date));
  lines.push(`## Date-Wise Chronological Work Log (${chronologicalLogs.length})`);
  if (chronologicalLogs.length === 0) {
    lines.push('No incremental progress logs recorded.');
  } else {
    for (const l of chronologicalLogs) {
      const handoverText = (l as any).handover_to
        ? ` | Given to: ${(l as any).handover_to}${(l as any).handover_contact ? ` (${(l as any).handover_contact})` : ''}${(l as any).followup_feedback ? ` | Feedback: ${(l as any).followup_feedback}` : ''}`
        : '';
      lines.push(`${formatDateDMY(l.log_date)} — ${l.task_title}: ${l.note} (${l.outcome})${handoverText}`);
    }
  }

  return buildSimpleMultipagePdf(
    `Project Report: ${project.title}`,
    `Generated on ${generatedStr} | A4 Print Format`,
    lines
  );
}

export async function generateProjectDocxReport(data: ProjectReportData): Promise<Buffer> {
  const { project, sites, tasks, progressLogs } = data;
  const generatedStr = formatDateDMY(new Date().toISOString().slice(0, 10));

  const combinedTasks = tasks.filter((t: any) => !t.site_name && t.task_scope !== 'site');
  const siteTasks = tasks.filter((t: any) => Boolean(t.site_name) || t.task_scope === 'site');
  const buildTaskTable = (rowsList: typeof tasks) =>
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: ['Seq', 'Site', 'Task Title', 'Assignee / Contact', 'Date', 'Status'].map(
            (h) =>
              new TableCell({
                width: { size: 16, type: WidthType.PERCENTAGE },
                children: [new Paragraph({ children: [new TextRun({ text: h, bold: true })] })],
              })
          ),
        }),
        ...rowsList.map(
          (t) =>
            new TableRow({
              children: [
                String(t.sequence_order),
                t.site_name || 'Combined',
                t.title,
                `${t.assigned_to || '-'} ${t.assigned_contact ? `(${t.assigned_contact})` : ''}`,
                formatDateDMY(t.scheduled_date) || '-',
                t.status,
              ].map((val) => new TableCell({ children: [new Paragraph(val)] })),
            }),
        ),
      ],
    });

  const children: Array<Paragraph | Table> = [
    new Paragraph({
      text: 'OFFICE MANAGEMENT — PROJECT EXECUTION REPORT',
      heading: HeadingLevel.HEADING_1,
    }),
    new Paragraph({
      children: [
        new TextRun({ text: FILE_AUTHOR_FOOTER, italics: true }),
        new TextRun({ text: `   |   Generated: ${generatedStr}` }),
      ],
    }),
    new Paragraph({ text: `${project.project_code} — ${project.title}`, heading: HeadingLevel.HEADING_2 }),
    new Paragraph(`Priority: ${project.priority} | Stage: ${(project as any).lifecycle_stage || project.status}`),
    new Paragraph(`Client: ${project.client_name} (${project.client_contact || 'No phone'}) | Due Date: ${formatDateDMY(project.due_date) || 'Not set'}`),
  ];

  if (project.has_multiple_sites && sites.length > 0) {
    children.push(new Paragraph({ text: 'Sites', heading: HeadingLevel.HEADING_2 }));
    for (const s of sites) {
      children.push(new Paragraph(`• ${s.site_code}: ${s.site_name} — ${s.location || '-'} (${s.contact_person || '-'} / ${s.contact_number || '-'})`));
    }
  }

  children.push(new Paragraph({ text: 'Combined Project Tasks', heading: HeadingLevel.HEADING_2 }));
  children.push(buildTaskTable(combinedTasks));

  if (siteTasks.length > 0 || project.has_multiple_sites) {
    children.push(new Paragraph({ text: 'Site-Specific Tasks', heading: HeadingLevel.HEADING_2 }));
    children.push(buildTaskTable(siteTasks));
  }

  const chronologicalLogs = [...progressLogs].sort((a, b) => a.log_date.localeCompare(b.log_date));
  children.push(new Paragraph({ text: 'Date-Wise Chronological Work Log', heading: HeadingLevel.HEADING_2 }));
  if (chronologicalLogs.length === 0) {
    children.push(new Paragraph('No progress logs recorded yet.'));
  } else {
    for (const log of chronologicalLogs) {
      const handoverText = (log as any).handover_to
        ? ` | Given to: ${(log as any).handover_to}${(log as any).handover_contact ? ` (${(log as any).handover_contact})` : ''}${(log as any).followup_feedback ? ` | Feedback: ${(log as any).followup_feedback}` : ''}`
        : '';
      children.push(new Paragraph(`${formatDateDMY(log.log_date)} — ${log.task_title}: ${log.note} (${log.outcome})${handoverText}`));
    }
  }

  const doc = new Document({
    creator: FILE_AUTHOR_METADATA,
    lastModifiedBy: FILE_AUTHOR_NAME,
    title: `Project Report — ${project.title}`,
    sections: [{ children }],
  });
  return Packer.toBuffer(doc);
}

export async function generateCourtCasePdfReport(data: CourtCaseReportData): Promise<Buffer> {
  const { courtCase, parties, hearings, tasks, transfers = [], higherRefs = [] } = data;
  const generatedStr = formatDateDMY(new Date().toISOString().slice(0, 10));
  const badis = parties.filter((p) => p.role === 'badi');
  const bibadis = parties.filter((p) => p.role === 'bibadi');
  const counselLabel = courtCase.counsel_type === 'Barrister' ? 'Barrister' : 'Advocate';
  const supportList = parseSupportContacts(courtCase);
  const appliedSections = parseLegalSectionsJson(courtCase.legal_sections_json);
  const sectionLine = appliedSections.length
    ? `Applied Sections / Laws: ${appliedSections
        .map((s) => `${s.act} Sec. ${s.section}${s.titleEn ? ` (${s.titleEn})` : ''}`)
        .join('; ')}`
    : '';

  const lines: string[] = [
    `## Case Identification`,
    `Ref: ${courtCase.ref_no} | Case No: ${courtCase.case_no || 'Pending'} (Year: ${courtCase.case_year}) | Court: ${courtCase.court_no || courtCase.thana_name || '-'}`,
    ...(courtCase.court_level ? [`Court Forum: ${formatCourtForumLabel(courtCase.court_level, 'en')}`] : []),
    ...(sectionLine ? [sectionLine] : []),
    ...(courtCase.thana_name || courtCase.thana_case_no
      ? [`Thana FIR Origin: ${courtCase.thana_case_no || '-'}, Dated ${formatDateDMY(courtCase.thana_case_date) || '-'}, ${courtCase.thana_name || '-'} Thana`]
      : []),
    `Title / Summary: ${courtCase.case_name || courtCase.short_details || courtCase.case_no} | Stage: ${(courtCase as any).lifecycle_stage || courtCase.status}`,
    ...(courtCase.short_details ? [`Short Details: ${courtCase.short_details}`] : []),
    `Our Client Side: ${courtCase.represented_side.toUpperCase()} (${courtCase.represented_party_names || 'Specified parties'})`,
    ...(courtCase.docs_receipt_date ? [`Documents Receipt Date: ${formatDateDMY(courtCase.docs_receipt_date)}`] : []),
    `Entry / 1st Hearing Date: ${formatDateDMY(courtCase.entry_date) || 'Pending Filing / Pre-2027'} | Next Hearing Date: ${formatDateDMY(courtCase.next_hearing_date) || 'Pending'}`,
    ...(courtCase.assigned_person || courtCase.assigned_contact
      ? [`${counselLabel}: ${courtCase.assigned_person || '-'}${courtCase.assigned_contact ? ` (${courtCase.assigned_contact})` : ''}`]
      : []),
    ...supportList.map((s) => `${s.role}: ${s.name || '-'}${s.contact ? ` (${s.contact})` : ''}`),
    `## Badi (Plaintiffs)`,
    ...(badis.length
      ? badis.map((p, idx) => `${idx + 1}. ${p.party_name} | Phone: ${p.contact_number || '-'}${p.is_our_client ? ' — Our Client' : ''}`)
      : ['None listed']),
    `## Bibadi (Defendants)`,
    ...(bibadis.length
      ? bibadis.map((p, idx) => `${idx + 1}. ${p.party_name} | Phone: ${p.contact_number || '-'}${p.is_our_client ? ' — Our Client' : ''}`)
      : ['None listed']),
    ...(transfers.length
      ? [
          `## Court Transfer History (${transfers.length})`,
          ...transfers.map(
            (tr) =>
              `${formatDateDMY(tr.transfer_date)}: ${tr.from_case_no || '-'} (${tr.from_court_no || tr.from_court_level}) -> ${tr.to_case_no || '-'} (${tr.to_court_no || tr.to_court_level})${tr.reason ? ` — ${tr.reason}` : ''}`
          ),
        ]
      : []),
    ...(higherRefs.length
      ? [
          `## Higher Court Appeals / Revisions / HCD Stay References (${higherRefs.length})`,
          ...higherRefs.map(
            (hr) =>
              `${hr.ref_type.toUpperCase()}: ${hr.higher_case_no} (${hr.higher_court_name}) | Filed: ${formatDateDMY(hr.filed_date) || '-'} | Stay: ${hr.stay_status} | Judge Wait Dates: ${hr.judge_wait_dates}/2`
          ),
        ]
      : []),
    `## Hearing History & Updates (${hearings.length})`,
    ...(hearings.length
      ? hearings.map((h) => `${formatDateDMY(h.hearing_date)}: ${h.task_update} -> Next: ${formatDateDMY(h.next_hearing_date) || 'Pending'}${h.is_backfilled ? ' (Backfilled)' : ''}`)
      : ['No hearings recorded yet.']),
    `## Ongoing Operational Case Tasks (${tasks.length})`,
    ...(tasks.length
      ? tasks.map((t) => `${t.title} — ${t.status} | Due: ${formatDateDMY(t.due_date) || '-'} | ${t.assigned_to || '-'} (${t.contact_number || '-'})`)
      : ['No operational case tasks recorded.']),
  ];

  return buildSimpleMultipagePdf(
    `Court Case Report: ${courtCase.case_no || courtCase.thana_case_no || courtCase.ref_no} (${courtCase.ref_no})`,
    `${courtCase.case_name || courtCase.short_details || courtCase.case_no} | Generated ${generatedStr}`,
    lines
  );
}

export async function generateCourtCaseDocxReport(data: CourtCaseReportData): Promise<Buffer> {
  const { courtCase, parties, hearings, tasks, transfers = [], higherRefs = [] } = data;
  const generatedStr = formatDateDMY(new Date().toISOString().slice(0, 10));
  const badis = parties.filter((p) => p.role === 'badi');
  const bibadis = parties.filter((p) => p.role === 'bibadi');
  const counselLabel = courtCase.counsel_type === 'Barrister' ? 'Barrister' : 'Advocate';
  const supportList = parseSupportContacts(courtCase);
  const appliedSections = parseLegalSectionsJson(courtCase.legal_sections_json);

  const hearingRows = [
    new TableRow({
      children: ['Hearing Date', 'Task / Action Update', 'Next Date'].map(
        (h) =>
          new TableCell({
            children: [new Paragraph({ children: [new TextRun({ text: h, bold: true })] })],
          })
      ),
    }),
    ...hearings.map(
      (h) =>
        new TableRow({
          children: [formatDateDMY(h.hearing_date), h.task_update, formatDateDMY(h.next_hearing_date) || 'Pending'].map(
            (v) => new TableCell({ children: [new Paragraph(v)] })
          ),
        })
    ),
  ];

  const doc = new Document({
    creator: FILE_AUTHOR_METADATA,
    lastModifiedBy: FILE_AUTHOR_NAME,
    title: `Court Case Report — ${courtCase.ref_no}`,
    sections: [
      {
        children: [
          new Paragraph({ text: 'OFFICE MANAGEMENT — COURT CASE REPORT', heading: HeadingLevel.HEADING_1 }),
          new Paragraph({
            children: [
              new TextRun({ text: FILE_AUTHOR_FOOTER, italics: true }),
              new TextRun({ text: `   |   Generated: ${generatedStr}` }),
            ],
          }),
          new Paragraph({ text: `Ref: ${courtCase.ref_no} | Case No: ${courtCase.case_no || courtCase.thana_case_no || 'Pending'} | Court: ${courtCase.court_no || courtCase.thana_name || '-'}`, heading: HeadingLevel.HEADING_2 }),
          ...(courtCase.court_level ? [new Paragraph(`Court Forum: ${formatCourtForumLabel(courtCase.court_level, 'en')}`)] : []),
          ...(appliedSections.length
            ? [
                new Paragraph(
                  `Applied Sections / Laws: ${appliedSections
                    .map((s) => `${s.act} Sec. ${s.section}${s.titleEn ? ` (${s.titleEn})` : ''}`)
                    .join('; ')}`
                ),
              ]
            : []),
          new Paragraph(`Summary: ${courtCase.case_name || courtCase.case_no} | Stage: ${(courtCase as any).lifecycle_stage || courtCase.status} | Our Client: ${courtCase.represented_side.toUpperCase()} (${courtCase.represented_party_names || 'Specified parties'})`),
          ...(courtCase.thana_name || courtCase.thana_case_no
            ? [new Paragraph(`Thana FIR Origin: ${courtCase.thana_case_no || '-'}, Dated ${formatDateDMY(courtCase.thana_case_date) || '-'}, ${courtCase.thana_name || '-'} Thana`)]
            : []),
          ...(courtCase.short_details ? [new Paragraph(`Short Details: ${courtCase.short_details}`)] : []),
          ...(courtCase.docs_receipt_date ? [new Paragraph(`Documents Receipt Date: ${formatDateDMY(courtCase.docs_receipt_date)}`)] : []),
          new Paragraph(`Entry / 1st Hearing Date: ${formatDateDMY(courtCase.entry_date) || 'Pending Filing / Pre-2027'} | Next Hearing: ${formatDateDMY(courtCase.next_hearing_date) || 'Pending'}`),
          ...(courtCase.assigned_person || courtCase.assigned_contact
            ? [
                new Paragraph(
                  `${counselLabel}: ${courtCase.assigned_person || '-'}${courtCase.assigned_contact ? ` (${courtCase.assigned_contact})` : ''}`
                ),
              ]
            : []),
          ...supportList.map(
            (s) => new Paragraph(`${s.role}: ${s.name || '-'}${s.contact ? ` (${s.contact})` : ''}`)
          ),
          new Paragraph({ text: 'Badi (Plaintiffs)', heading: HeadingLevel.HEADING_2 }),
          ...badis.map((p) => new Paragraph(`• ${p.party_name} (${p.contact_number || '-'})${p.is_our_client ? ' — Our Client' : ''}`)),
          new Paragraph({ text: 'Bibadi (Defendants)', heading: HeadingLevel.HEADING_2 }),
          ...bibadis.map((p) => new Paragraph(`• ${p.party_name} (${p.contact_number || '-'})${p.is_our_client ? ' — Our Client' : ''}`)),
          ...(transfers.length
            ? [
                new Paragraph({ text: 'Court Transfer History', heading: HeadingLevel.HEADING_2 }),
                ...transfers.map(
                  (tr) =>
                    new Paragraph(
                      `• ${formatDateDMY(tr.transfer_date)}: ${tr.from_case_no || '-'} (${tr.from_court_no || tr.from_court_level}) -> ${tr.to_case_no || '-'} (${tr.to_court_no || tr.to_court_level})${tr.reason ? ` — ${tr.reason}` : ''}`
                    )
                ),
              ]
            : []),
          ...(higherRefs.length
            ? [
                new Paragraph({ text: 'Higher Court Appeals / Revisions / HCD Stay References', heading: HeadingLevel.HEADING_2 }),
                ...higherRefs.map(
                  (hr) =>
                    new Paragraph(
                      `• ${hr.ref_type.toUpperCase()}: ${hr.higher_case_no} (${hr.higher_court_name}) | Filed: ${formatDateDMY(hr.filed_date) || '-'} | Stay: ${hr.stay_status} | Wait Dates: ${hr.judge_wait_dates}/2`
                    )
                ),
              ]
            : []),
          new Paragraph({ text: 'Hearing History', heading: HeadingLevel.HEADING_2 }),
          new Table({ rows: hearingRows, width: { size: 100, type: WidthType.PERCENTAGE } }),
          new Paragraph({ text: 'Ongoing Operational Tasks', heading: HeadingLevel.HEADING_2 }),
          ...tasks.map((t) => new Paragraph(`• ${t.title} — ${t.status} — Due: ${formatDateDMY(t.due_date) || '-'} — ${t.assigned_to || '-'} ${t.contact_number || ''}`)),
        ],
      },
    ],
  });

  return Packer.toBuffer(doc);
}
