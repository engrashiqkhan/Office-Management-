export interface BdLegalSectionDef {
  act: string;
  actBn: string;
  section: string;
  titleEn: string;
  titleBn: string;
  amendmentNote?: string;
}

export interface LegalSectionItem {
  act: string;
  section: string;
  titleEn?: string;
  titleBn?: string;
}

export interface LawfulCourtForumOption {
  value: string;
  labelEn: string;
  labelBn: string;
  groupEn: string;
  groupBn: string;
  statuteRef: string;
}

export interface LawfulCasePrefixOption {
  value: string;
  labelEn: string;
  labelBn: string;
  groupEn: string;
  groupBn: string;
  defaultForum: string;
}

export const LAWFUL_COURT_FORUMS: LawfulCourtForumOption[] = [
  // 1. Pre-Cognizance / Police Station (CrPC 1898 Sec. 154)
  {
    value: 'thana',
    labelEn: 'Thana / Police Station (FIR Stage)',
    labelBn: 'থানা / পুলিশ স্টেশন (এজাহার পর্যায়)',
    groupEn: 'Pre-Cognizance (Police Station)',
    groupBn: 'থানা পর্যায় (এজাহার)',
    statuteRef: 'CrPC Sec. 154',
  },
  // 2. Criminal — Courts of Magistrates (CrPC 1898 Sec. 6)
  {
    value: 'cmm',
    labelEn: 'CMM Court (Chief Metropolitan Magistrate)',
    labelBn: 'সিএমএম আদালত (চিফ মেট্রোপলিটন ম্যাজিস্ট্রেট)',
    groupEn: 'Magistrate Courts (CrPC Sec. 6)',
    groupBn: 'ম্যাজিস্ট্রেট আদালত (ফৌজদারি কার্যবিধি ধারা ৬)',
    statuteRef: 'CrPC Sec. 6 & 18',
  },
  {
    value: 'mm',
    labelEn: 'ACMM / Metropolitan Magistrate (MM)',
    labelBn: 'এসিএমএম / মেট্রোপলিটন ম্যাজিস্ট্রেট (MM)',
    groupEn: 'Magistrate Courts (CrPC Sec. 6)',
    groupBn: 'ম্যাজিস্ট্রেট আদালত (ফৌজদারি কার্যবিধি ধারা ৬)',
    statuteRef: 'CrPC Sec. 18',
  },
  {
    value: 'cjm',
    labelEn: 'CJM Court (Chief Judicial Magistrate)',
    labelBn: 'সিজেএম আদালত (চিফ জুডিশিয়াল ম্যাজিস্ট্রেট)',
    groupEn: 'Magistrate Courts (CrPC Sec. 6)',
    groupBn: 'ম্যাজিস্ট্রেট আদালত (ফৌজদারি কার্যবিধি ধারা ৬)',
    statuteRef: 'CrPC Sec. 6 & 11',
  },
  {
    value: 'jm',
    labelEn: 'Senior Judicial / Judicial Magistrate',
    labelBn: 'সিনিয়র জুডিশিয়াল / জুডিশিয়াল ম্যাজিস্ট্রেট আদালত',
    groupEn: 'Magistrate Courts (CrPC Sec. 6)',
    groupBn: 'ম্যাজিস্ট্রেট আদালত (ফৌজদারি কার্যবিধি ধারা ৬)',
    statuteRef: 'CrPC Sec. 11',
  },
  // 3. Criminal — Courts of Session (CrPC 1898 Sec. 6 & 9)
  {
    value: 'metro_sessions',
    labelEn: 'Metropolitan Sessions Judge Court (Mohanagar)',
    labelBn: 'মহানগর দায়রা জজ আদালত',
    groupEn: 'Courts of Session (CrPC Sec. 6 & 9)',
    groupBn: 'দায়রা আদালত (ফৌজদারি কার্যবিধি ধারা ৬ ও ৯)',
    statuteRef: 'CrPC Sec. 9',
  },
  {
    value: 'sessions',
    labelEn: 'District & Sessions Judge Court',
    labelBn: 'জেলা ও দায়রা জজ আদালত',
    groupEn: 'Courts of Session (CrPC Sec. 6 & 9)',
    groupBn: 'দায়রা আদালত (ফৌজদারি কার্যবিধি ধারা ৬ ও ৯)',
    statuteRef: 'CrPC Sec. 9',
  },
  {
    value: 'addl_sessions',
    labelEn: 'Additional / Joint Sessions Judge Court',
    labelBn: 'অতিরিক্ত / যুগ্ম দায়রা জজ আদালত',
    groupEn: 'Courts of Session (CrPC Sec. 6 & 9)',
    groupBn: 'দায়রা আদালত (ফৌজদারি কার্যবিধি ধারা ৬ ও ৯)',
    statuteRef: 'CrPC Sec. 9(3)',
  },
  // 4. Civil Courts (Civil Courts Act, 1887 Sec. 3 & CPC 1908)
  {
    value: 'civil_judge',
    labelEn: 'Assistant Judge / Civil Judge Court',
    labelBn: 'সহকারী জজ / দেওয়ানি আদালত',
    groupEn: 'Civil Courts (Civil Courts Act, 1887)',
    groupBn: 'দেওয়ানি আদালত (সিভিল কোর্টস অ্যাক্ট ১৮৮৭)',
    statuteRef: 'Civil Courts Act Sec. 3',
  },
  {
    value: 'senior_civil_judge',
    labelEn: 'Senior Assistant / Senior Civil Judge Court',
    labelBn: 'সিনিয়র সহকারী জজ / সিনিয়র দেওয়ানি আদালত',
    groupEn: 'Civil Courts (Civil Courts Act, 1887)',
    groupBn: 'দেওয়ানি আদালত (সিভিল কোর্টস অ্যাক্ট ১৮৮৭)',
    statuteRef: 'Civil Courts Act Sec. 3',
  },
  {
    value: 'joint_district_judge',
    labelEn: 'Joint District Judge Court',
    labelBn: 'যুগ্ম জেলা জজ আদালত',
    groupEn: 'Civil Courts (Civil Courts Act, 1887)',
    groupBn: 'দেওয়ানি আদালত (সিভিল কোর্টস অ্যাক্ট ১৮৮৭)',
    statuteRef: 'Civil Courts Act Sec. 3',
  },
  {
    value: 'addl_district_judge',
    labelEn: 'Additional District Judge Court',
    labelBn: 'অতিরিক্ত জেলা জজ আদালত',
    groupEn: 'Civil Courts (Civil Courts Act, 1887)',
    groupBn: 'দেওয়ানি আদালত (সিভিল কোর্টস অ্যাক্ট ১৮৮৭)',
    statuteRef: 'Civil Courts Act Sec. 8',
  },
  {
    value: 'district_judge',
    labelEn: 'District Judge Court',
    labelBn: 'জেলা জজ আদালত',
    groupEn: 'Civil Courts (Civil Courts Act, 1887)',
    groupBn: 'দেওয়ানি আদালত (সিভিল কোর্টস অ্যাক্ট ১৮৮৭)',
    statuteRef: 'Civil Courts Act Sec. 3',
  },
  // 5. Special Courts & Statutory Tribunals
  {
    value: 'artha_rin',
    labelEn: 'Artha Rin Adalat (Money Loan Court)',
    labelBn: 'অর্থ ঋণ আদালত (আইন ২০০৩)',
    groupEn: 'Special Courts & Tribunals',
    groupBn: 'বিশেষ আদালত ও ট্রাইব্যুনাল',
    statuteRef: 'Artha Rin Adalat Ain 2003',
  },
  {
    value: 'special_judge',
    labelEn: 'Special Judge Court (ACC / Dudok)',
    labelBn: 'বিশেষ জজ আদালত (দুদক)',
    groupEn: 'Special Courts & Tribunals',
    groupBn: 'বিশেষ আদালত ও ট্রাইব্যুনাল',
    statuteRef: 'Criminal Law Amendment Act 1958',
  },
  {
    value: 'nari_shishu',
    labelEn: 'Nari O Shishu Nirjatan Daman Tribunal',
    labelBn: 'নারী ও শিশু নির্যাতন দমন ট্রাইব্যুনাল',
    groupEn: 'Special Courts & Tribunals',
    groupBn: 'বিশেষ আদালত ও ট্রাইব্যুনাল',
    statuteRef: 'Ain 2000 Sec. 26',
  },
  {
    value: 'cyber_tribunal',
    labelEn: 'Cyber Tribunal',
    labelBn: 'সাইবার ট্রাইব্যুনাল',
    groupEn: 'Special Courts & Tribunals',
    groupBn: 'বিশেষ আদালত ও ট্রাইব্যুনাল',
    statuteRef: 'Cyber Security / Protection Law',
  },
  {
    value: 'labour_court',
    labelEn: 'Labour Court / Labour Appellate Tribunal',
    labelBn: 'শ্রম আদালত / শ্রম আপিল ট্রাইব্যুনাল',
    groupEn: 'Special Courts & Tribunals',
    groupBn: 'বিশেষ আদালত ও ট্রাইব্যুনাল',
    statuteRef: 'Bangladesh Labour Act 2006',
  },
  {
    value: 'family_court',
    labelEn: 'Family Court (Paribarik Adalat)',
    labelBn: 'পারিবারিক আদালত',
    groupEn: 'Special Courts & Tribunals',
    groupBn: 'বিশেষ আদালত ও ট্রাইব্যুনাল',
    statuteRef: 'Family Courts Act 2023',
  },
  // 6. Supreme Court of Bangladesh (Constitution Art. 94)
  {
    value: 'high_court',
    labelEn: 'High Court Division (Supreme Court)',
    labelBn: 'হাইকোর্ট বিভাগ (বাংলাদেশ সুপ্রিম কোর্ট)',
    groupEn: 'Supreme Court of Bangladesh (Art. 94)',
    groupBn: 'বাংলাদেশ সুপ্রিম কোর্ট (সংবিধান অনুচ্ছেদ ৯৪)',
    statuteRef: 'Constitution Art. 94 & 101-102',
  },
  {
    value: 'appellate_division',
    labelEn: 'Appellate Division (Supreme Court)',
    labelBn: 'আপিল বিভাগ (বাংলাদেশ সুপ্রিম কোর্ট)',
    groupEn: 'Supreme Court of Bangladesh (Art. 94)',
    groupBn: 'বাংলাদেশ সুপ্রিম কোর্ট (সংবিধান অনুচ্ছেদ ৯৪)',
    statuteRef: 'Constitution Art. 103',
  },
];

export const LAWFUL_CASE_PREFIXES: LawfulCasePrefixOption[] = [
  // Criminal
  {
    value: 'CR',
    labelEn: 'CR Case (Complaint Register — Magistrate)',
    labelBn: 'সিআর (CR) মামলা (নালিশি মামলা — ম্যাজিস্ট্রেট)',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'cmm',
  },
  {
    value: 'CR (NI 138)',
    labelEn: 'NI Act 138 — CR Case (Cheque Dishonour, Filing Stage)',
    labelBn: 'এনআই অ্যাক্ট ১৩৮ — সিআর মামলা (চেক ডিসঅনার, দায়ের পর্যায়)',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'cmm',
  },
  {
    value: 'Metro Sessions (NI 138)',
    labelEn: 'NI Act 138 — Metro Sessions Case (Cheque Dishonour Trial)',
    labelBn: 'এনআই অ্যাক্ট ১৩৮ — মহানগর দায়রা মামলা (চেক ডিসঅনার বিচার)',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'metro_sessions',
  },
  {
    value: 'Sessions (NI 138)',
    labelEn: 'NI Act 138 — District Sessions Case (Cheque Dishonour Trial)',
    labelBn: 'এনআই অ্যাক্ট ১৩৮ — জেলা দায়রা মামলা (চেক ডিসঅনার বিচার)',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'sessions',
  },
  {
    value: 'GR',
    labelEn: 'GR Case (General Register — Police Report)',
    labelBn: 'জিআর (GR) মামলা (পুলিশ প্রতিবেদনভিত্তিক)',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'cmm',
  },
  {
    value: 'Thana FIR',
    labelEn: 'Thana FIR (Police Station Ejahar / Mamla No)',
    labelBn: 'থানা এজাহার / পুলিশ মামলা (জিআর-পূর্ব)',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'thana',
  },
  {
    value: 'Non-GR',
    labelEn: 'Non-GR (Petty / Non-Cognizable)',
    labelBn: 'নন-জিআর (Non-GR) মামলা',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'cmm',
  },
  {
    value: 'Metro Sessions',
    labelEn: 'Metro Sessions Case (Sessions Trial)',
    labelBn: 'মহানগর দায়রা মামলা',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'metro_sessions',
  },
  {
    value: 'Sessions',
    labelEn: 'Sessions Case (District Sessions Trial)',
    labelBn: 'দায়রা মামলা (জেলা দায়রা জজ)',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'sessions',
  },
  {
    value: 'Special Tribunal',
    labelEn: 'Special Tribunal Case',
    labelBn: 'বিশেষ ট্রাইব্যুনাল মামলা',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'addl_sessions',
  },
  {
    value: 'Dudok GR',
    labelEn: 'Dudok GR / Special Case (ACC)',
    labelBn: 'দুদক জিআর / বিশেষ মামলা',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'special_judge',
  },
  {
    value: 'Nari O Shishu',
    labelEn: 'Nari O Shishu Case',
    labelBn: 'নারী ও শিশু নির্যাতন মামলা',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'nari_shishu',
  },
  {
    value: 'Cyber',
    labelEn: 'Cyber Tribunal Case',
    labelBn: 'সাইবার ট্রাইব্যুনাল মামলা',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'cyber_tribunal',
  },
  {
    value: 'Criminal Misc',
    labelEn: 'Criminal Misc. (Bail / Sec. 498 / 561A)',
    labelBn: 'ফৌজদারি বিবিধ (জামিন / ৫৬১ক)',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'sessions',
  },
  {
    value: 'Criminal Appeal',
    labelEn: 'Criminal Appeal',
    labelBn: 'ফৌজদারি আপিল',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'sessions',
  },
  {
    value: 'Criminal Revision',
    labelEn: 'Criminal Revision',
    labelBn: 'ফৌজদারি রিভিশন',
    groupEn: 'Criminal Cases',
    groupBn: 'ফৌজদারি মামলা',
    defaultForum: 'sessions',
  },
  // Civil & Commercial
  {
    value: 'Deoyani',
    labelEn: 'Deoyani / Title Suit (Civil Suit)',
    labelBn: 'দেওয়ানি / স্বত্ব মোকদ্দমা',
    groupEn: 'Civil & Special Suits',
    groupBn: 'দেওয়ানি ও বিশেষ মোকদ্দমা',
    defaultForum: 'civil_judge',
  },
  {
    value: 'Money Suit',
    labelEn: 'Money Suit',
    labelBn: 'অর্থ মোকদ্দমা (মানি স্যুট)',
    groupEn: 'Civil & Special Suits',
    groupBn: 'দেওয়ানি ও বিশেষ মোকদ্দমা',
    defaultForum: 'joint_district_judge',
  },
  {
    value: 'Artha Rin',
    labelEn: 'Artha Rin Suit (Money Loan Court)',
    labelBn: 'অর্থ ঋণ মামলা',
    groupEn: 'Civil & Special Suits',
    groupBn: 'দেওয়ানি ও বিশেষ মোকদ্দমা',
    defaultForum: 'artha_rin',
  },
  {
    value: 'Civil Misc',
    labelEn: 'Civil Misc. (Injunction / Restoration)',
    labelBn: 'দেওয়ানি বিবিধ মোকদ্দমা',
    groupEn: 'Civil & Special Suits',
    groupBn: 'দেওয়ানি ও বিশেষ মোকদ্দমা',
    defaultForum: 'civil_judge',
  },
  {
    value: 'Civil Appeal',
    labelEn: 'Civil Appeal',
    labelBn: 'দেওয়ানি আপিল',
    groupEn: 'Civil & Special Suits',
    groupBn: 'দেওয়ানি ও বিশেষ মোকদ্দমা',
    defaultForum: 'district_judge',
  },
  {
    value: 'Civil Revision',
    labelEn: 'Civil Revision',
    labelBn: 'দেওয়ানি রিভিশন',
    groupEn: 'Civil & Special Suits',
    groupBn: 'দেওয়ানি ও বিশেষ মোকদ্দমা',
    defaultForum: 'district_judge',
  },
  {
    value: 'Family Suit',
    labelEn: 'Family Suit (Paribarik Mamla)',
    labelBn: 'পারিবারিক মোকদ্দমা',
    groupEn: 'Civil & Special Suits',
    groupBn: 'দেওয়ানি ও বিশেষ মোকদ্দমা',
    defaultForum: 'family_court',
  },
  {
    value: 'Execution / Jari',
    labelEn: 'Execution / Jari Suit (Decree Execution)',
    labelBn: 'ডিক্রি জারি / অর্থ ঋণ জারি মোকদ্দমা',
    groupEn: 'Civil & Special Suits',
    groupBn: 'দেওয়ানি ও বিশেষ মোকদ্দমা',
    defaultForum: 'artha_rin',
  },
  {
    value: 'Labour Suit',
    labelEn: 'Labour Court Case (BLA / IR / Termination)',
    labelBn: 'শ্রম আদালত মামলা (বাংলাদেশ শ্রম আইন ২০০৬)',
    groupEn: 'Civil & Special Suits',
    groupBn: 'দেওয়ানি ও বিশেষ মোকদ্দমা',
    defaultForum: 'labour_court',
  },
  {
    value: 'Arbitration',
    labelEn: 'Arbitration Case (Arbitration Act 2001)',
    labelBn: 'সালিসি মামলা (আরবিট্রেশন আইন ২০০১)',
    groupEn: 'Civil & Special Suits',
    groupBn: 'দেওয়ানি ও বিশেষ মোকদ্দমা',
    defaultForum: 'district_judge',
  },
  {
    value: 'Succession / Probate',
    labelEn: 'Succession Certificate / Probate Case',
    labelBn: 'উত্তরাধিকার সনদ / প্রোবেট মামলা',
    groupEn: 'Civil & Special Suits',
    groupBn: 'দেওয়ানি ও বিশেষ মোকদ্দমা',
    defaultForum: 'district_judge',
  },
  {
    value: 'Land Survey',
    labelEn: 'Land Survey Tribunal / Mutation Appeal',
    labelBn: 'ল্যান্ড সার্ভে ট্রাইব্যুনাল / নামজারি আপিল',
    groupEn: 'Civil & Special Suits',
    groupBn: 'দেওয়ানি ও বিশেষ মোকদ্দমা',
    defaultForum: 'civil_judge',
  },
  // Supreme Court of Bangladesh
  {
    value: 'Writ',
    labelEn: 'Writ Petition (HCD, Art. 102)',
    labelBn: 'রিট পিটিশন (হাইকোর্ট বিভাগ)',
    groupEn: 'Supreme Court (HCD / AD)',
    groupBn: 'সুপ্রিম কোর্ট (হাইকোর্ট / আপিল বিভাগ)',
    defaultForum: 'high_court',
  },
  {
    value: 'Company Matter',
    labelEn: 'Company Matter (HCD, Companies Act 1994)',
    labelBn: 'কোম্পানি ম্যাটার (হাইকোর্ট, এজিএম/আরজেএসসি)',
    groupEn: 'Supreme Court (HCD / AD)',
    groupBn: 'সুপ্রিম কোর্ট (হাইকোর্ট / আপিল বিভাগ)',
    defaultForum: 'high_court',
  },
  {
    value: 'First Appeal (FA)',
    labelEn: 'First Appeal (HCD)',
    labelBn: 'ফার্স্ট আপিল (হাইকোর্ট বিভাগ)',
    groupEn: 'Supreme Court (HCD / AD)',
    groupBn: 'সুপ্রিম কোর্ট (হাইকোর্ট / আপিল বিভাগ)',
    defaultForum: 'high_court',
  },
  {
    value: 'Civil Petition (CP)',
    labelEn: 'Civil Petition for Leave to Appeal (AD)',
    labelBn: 'সিভিল পিটিশন (আপিল বিভাগ)',
    groupEn: 'Supreme Court (HCD / AD)',
    groupBn: 'সুপ্রিম কোর্ট (হাইকোর্ট / আপিল বিভাগ)',
    defaultForum: 'appellate_division',
  },
  {
    value: 'Criminal Petition (CrPLA)',
    labelEn: 'Criminal Petition for Leave to Appeal (AD)',
    labelBn: 'ক্রিমিনাল পিটিশন (আপিল বিভাগ)',
    groupEn: 'Supreme Court (HCD / AD)',
    groupBn: 'সুপ্রিম কোর্ট (হাইকোর্ট / আপিল বিভাগ)',
    defaultForum: 'appellate_division',
  },
];

export function formatCourtForumLabel(code?: string | null, lang: 'en' | 'bn' = 'en'): string {
  const clean = (code || '').trim();
  if (!clean) return '';
  if (clean === 'magistrate') {
    return lang === 'bn' ? 'ম্যাজিস্ট্রেট আদালত (CMM / CJM)' : 'Magistrate Court (CMM / CJM)';
  }
  const found = LAWFUL_COURT_FORUMS.find((f) => f.value === clean);
  if (found) return lang === 'bn' ? found.labelBn : found.labelEn;
  return clean;
}

const PENAL_CODE_ACT = 'The Penal Code, 1860';
const PENAL_CODE_ACT_BN = 'দণ্ডবিধি, ১৮৬০ (সর্বশেষ বাংলাদেশ সংশোধনীসহ)';

const pc = (
  section: string,
  titleEn: string,
  titleBn: string,
  amendmentNote?: string
): BdLegalSectionDef => ({
  act: PENAL_CODE_ACT,
  actBn: PENAL_CODE_ACT_BN,
  section,
  titleEn,
  titleBn,
  amendmentNote,
});

export const BD_STATUTORY_SECTIONS: BdLegalSectionDef[] = [
  // ===== THE PENAL CODE, 1860 (ACT XLV OF 1860 — WITH BANGLADESH AMENDMENTS) =====
  // Chapters I–III: Jurisdiction, General Explanations & Punishments
  pc('34', 'Acts done by several persons in furtherance of common intention', 'সাধারণ অভিপ্রায় বাস্তবায়নে একাধিক ব্যক্তির যৌথ অপরাধ ও সমদায়িত্ব'),
  pc('35', 'When such an act is criminal by reason of its being done with criminal knowledge or intention', 'অপরাধমূলক জ্ঞান বা অভিপ্রায়সহ সম্মিলিত কাজ অপরাধ হিসেবে গণ্য হওয়া'),
  pc('53', 'Punishments: Death, Imprisonment for Life, Rigorous/Simple Imprisonment, Forfeiture, Fine', 'দণ্ডসমূহ: মৃত্যুদণ্ড, যাবজ্জীবন কারাদণ্ড, সশ্রম/বিনাশ্রম কারাদণ্ড, সম্পত্তি বাজেয়াপ্ত ও অর্থদণ্ড', 'Ord. XLI of 1985 substituted Transportation with Imprisonment for Life'),
  pc('57', 'Fractions of terms of punishment: Imprisonment for life reckoned as 30 years', 'দণ্ডের ভগ্নাংশ হিসাব: যাবজ্জীবন কারাদণ্ড ৩০ বছর হিসেবে গণ্য হবে', 'Amended by Ord. XLI of 1985 (30 years rigorous imprisonment equivalent)'),
  pc('82', 'Act of a child under nine years of age (Absolute Criminal Immunity)', '৯ বছরের কম বয়সী শিশুর কাজ অপরাধ নয় (সম্পূর্ণ ফৌজদারি দায়মুক্তি)', 'Act XXIV of 2004 raised age limit from 7 to 9 years'),
  pc('83', 'Act of a child above nine and under twelve of immature understanding', '৯ থেকে ১২ বছরের কম বয়সী অপরিপক্ক বোধসম্পন্ন শিশুর কাজের দায়মুক্তি', 'Act XXIV of 2004 amended 7-12 to 9-12 years'),
  pc('84', 'Act of a person of unsound mind', 'অপ্রকৃতিস্থ বা মানসিক ভারসাম্যহীন ব্যক্তির কাজ অপরাধ নয়'),
  pc('96', 'Things done in private defence', 'আত্মরক্ষার ব্যক্তিগত অধিকার প্রয়োগে কৃত কাজ অপরাধ নয়'),
  pc('99', 'Acts against which there is no right of private defence', 'সরকারি কর্মচারীর সৎকার্য ও কোন কোন ক্ষেত্রে আত্মরক্ষার অধিকার প্রযোজ্য নয়'),
  pc('100', 'When right of private defence of body extends to causing death', 'দেহ রক্ষার্থে ব্যক্তিগত প্রতিরক্ষার অধিকার কখন মৃত্যু ঘটানো পর্যন্ত প্রযোজ্য'),

  // Chapters V & VA: Abetment & Criminal Conspiracy
  pc('107', 'Abetment of a thing (instigation, conspiracy, intentional aid)', 'অপরাধে প্ররোচনা, ষড়যন্ত্র বা ইচ্ছাকৃত সহায়তা দান (অ্যাবেটমেন্ট)'),
  pc('109', 'Punishment of abetment if the act abetted is committed in consequence', 'প্ররোচনার ফলে মূল অপরাধ সংঘটিত হলে সমপরিমাণ দণ্ড'),
  pc('114', 'Abettor present when offence is committed', 'অপরাধ সংঘটনের সময় প্ররোচনাদাতা ঘটনাস্থলে উপস্থিত থাকলে মূল অপরাধী হিসেবে গণ্য'),
  pc('120A', 'Definition of criminal conspiracy', 'অপরাধমূলক ষড়যন্ত্রের সংজ্ঞা (অবৈধ কাজে বা অবৈধ উপায়ে সম্মতি)'),
  pc('120B', 'Punishment of criminal conspiracy', 'অপরাধমূলক ষড়যন্ত্রের শাস্তি'),

  // Chapter VI–VIII: State, Public Tranquillity & Unlawful Assembly
  pc('121', 'Waging or attempting to wage war against Bangladesh', 'বাংলাদেশের বিরুদ্ধে যুদ্ধ ঘোষণা বা যুদ্ধের চেষ্টা (মৃত্যুদণ্ড/যাবজ্জীবন)', 'Adapted for Bangladesh'),
  pc('124A', 'Sedition', 'রাষ্ট্রদ্রোহিতা (সরকারের প্রতি ঘৃণা বা বিদ্বেষ সৃষ্টি)'),
  pc('141', 'Unlawful assembly (five or more persons with common unlawful object)', 'বেআইনি সমাবেশ (৫ বা ততোধিক ব্যক্তির অবৈধ উদ্দেশ্যে সমবেত হওয়া)'),
  pc('143', 'Being member of an unlawful assembly (up to 6 months or fine)', 'বেআইনি সমাবেশের সদস্য হওয়ার শাস্তি (৬ মাস পর্যন্ত কারাদণ্ড বা অর্থদণ্ড)'),
  pc('144', 'Joining unlawful assembly armed with deadly weapon (up to 2 years)', 'মারাত্মক অস্ত্রশস্ত্রসহ বেআইনি সমাবেশে যোগদানের শাস্তি (২ বছর পর্যন্ত)'),
  pc('147', 'Punishment for rioting (up to 2 years or fine)', 'দাঙ্গা-হাঙ্গামার শাস্তি (২ বছর পর্যন্ত কারাদণ্ড বা অর্থদণ্ড)'),
  pc('148', 'Rioting armed with deadly weapon (up to 3 years or fine)', 'মারাত্মক অস্ত্রসহ দাঙ্গা করার শাস্তি (৩ বছর পর্যন্ত কারাদণ্ড)'),
  pc('149', 'Every member of unlawful assembly guilty of offence committed in prosecution of common object', 'বেআইনি সমাবেশের অভিন্ন উদ্দেশ্যে সংঘটিত অপরাধের জন্য প্রত্যেক সদস্য দায়ী'),
  pc('153A', 'Promoting enmity between different groups on grounds of religion, race, etc.', 'ধর্ম, বর্ণ বা গোষ্ঠীর মধ্যে শত্রুতা ও বিদ্বেষ ছড়ানোর শাস্তি'),
  pc('160', 'Punishment for committing affray', 'প্রকাশ্য স্থানে মারামারি বা জনশান্তি ভঙ্গের শাস্তি'),

  // Chapter IX & X: Public Servants & Contempt of Lawful Authority
  pc('161', 'Public servant taking gratification other than legal remuneration (Bribery)', 'সরকারি কর্মচারীর ঘুষ বা অবৈধ পারিতোষিক গ্রহণ'),
  pc('166', 'Public servant disobeying law with intent to cause injury to any person', 'সরকারি কর্মচারীর ক্ষতির উদ্দেশ্যে আইন অমান্য করার শাস্তি'),
  pc('174', 'Non-attendance in obedience to an order from public servant (Summons/Notice)', 'আদালত বা সরকারি কর্মচারীর সমন/আদেশ অমান্য করে অনুপস্থিত থাকার শাস্তি'),
  pc('177', 'Furnishing false information to public servant', 'সরকারি কর্মচারীকে মিথ্যা তথ্য প্রদানের শাস্তি'),
  pc('182', 'False information with intent to cause public servant to use his lawful power to the injury of another', 'অন্যের ক্ষতি সাধনের উদ্দেশ্যে পুলিশ বা সরকারি কর্মচারীকে মিথ্যা সংবাদ/অভিযোগ দেওয়া'),
  pc('186', 'Obstructing public servant in discharge of public functions', 'সরকারি কর্মচারীর দায়িত্ব পালনে বাধা প্রদানের শাস্তি'),
  pc('188', 'Disobedience to order duly promulgated by public servant (e.g., Sec. 144 CrPC order)', 'সরকারি কর্মচারীর জারি করা আইনানুগ আদেশ (যেমন ১৪৪ ধারা) অমান্য করার শাস্তি'),
  pc('189', 'Threat of injury to public servant', 'সরকারি কর্মচারীকে ক্ষতি করার হুমকি প্রদান'),

  // Chapter XI: False Evidence & Offences Against Public Justice
  pc('191', 'Giving false evidence (Perjury)', 'আদালতে মিথ্যা সাক্ষ্য বা শপথনামা প্রদানের সংজ্ঞা'),
  pc('192', 'Fabricating false evidence', 'মিথ্যা সাক্ষ্য বা জাল প্রমাণাদি তৈরি করা'),
  pc('193', 'Punishment for false evidence (up to 7 years in judicial proceeding)', 'বিচারিক কার্যক্রমে মিথ্যা সাক্ষ্যের শাস্তি (৭ বছর পর্যন্ত কারাদণ্ড)'),
  pc('201', 'Causing disappearance of evidence of offence or giving false information to screen offender', 'অপরাধের আলামত নষ্ট বা গোপন করা এবং অপরাধীকে রক্ষার চেষ্টা'),
  pc('211', 'False charge of offence made with intent to injure', 'অন্যের ক্ষতির উদ্দেশ্যে মিথ্যা ফৌজদারি মামলা বা অভিযোগ দায়েরের শাস্তি'),
  pc('228', 'Intentional insult or interruption to public servant sitting in judicial proceeding', 'আদালতে বিচারকার্য চলাকালে বিচারককে ইচ্ছাকৃত অপমান বা বিঘ্ন সৃষ্টি'),

  // Chapter XIV: Public Health, Safety, Convenience & Decency
  pc('268', 'Public nuisance', 'গণ-উপদ্রব (জনসাধারণের ক্ষতি, বিপদ বা বিরক্তির কারণ সৃষ্টি)'),
  pc('279', 'Rash driving or riding on a public way', 'জনপথে বেপরোয়া ও দ্রুতগতিতে গাড়ি চালানোর শাস্তি'),
  pc('290', 'Punishment for public nuisance in cases not otherwise provided for', 'অন্যত্র দণ্ড নির্ধারিত না থাকা গণ-উপদ্রবের শাস্তি (অর্থদণ্ড)'),
  pc('292', 'Sale, distribution etc. of obscene books or objects', 'অশ্লীল বই, ছবি বা সামগ্রী বিক্রয় ও প্রচারের শাস্তি'),
  pc('294', 'Obscene acts and songs in any public place', 'প্রকাশ্য স্থানে অশ্লীল আচরণ বা গান করার শাস্তি'),

  // Chapter XV: Religion
  pc('295', 'Injuring or defiling place of worship with intent to insult religion', 'ধর্মীয় অনুভূতিতে আঘাত দিতে উপাসনালয় অপবিত্র বা ক্ষতিগ্রস্ত করা'),
  pc('295A', 'Deliberate and malicious acts intended to outrage religious feelings', 'ইচ্ছাকৃত ও বিদ্বেষমূলকভাবে ধর্মীয় অনুভূতিতে আঘাত হানার শাস্তি'),
  pc('298', 'Uttering words etc. with deliberate intent to wound religious feelings', 'ধর্মীয় অনুভূতিতে আঘাত দেওয়ার উদ্দেশ্যে ইচ্ছাকৃত উক্তি বা অঙ্গভঙ্গি'),

  // Chapter XVI: Offences Affecting the Human Body
  pc('299', 'Culpable homicide', 'অপরাধজনক নরহত্যা (প্রাণহানির অভিপ্রায় বা জ্ঞানসহ কৃত কাজ)'),
  pc('300', 'Murder (definition & exceptions)', 'খুন বা হত্যার সংজ্ঞা ও ব্যতিক্রমসমূহ'),
  pc('302', 'Punishment for murder (Death or imprisonment for life, and fine)', 'খুনের শাস্তি (মৃত্যুদণ্ড অথবা যাবজ্জীবন কারাদণ্ড ও অর্থদণ্ড)'),
  pc('304', 'Punishment for culpable homicide not amounting to murder', 'খুন বলে গণ্য নয় এমন অপরাধজনক নরহত্যার শাস্তি'),
  pc('304A', 'Causing death by negligence (not amounting to culpable homicide)', 'অবহেলা বা অসতর্কতার কারণে মৃত্যু ঘটানোর শাস্তি (৫ বছর পর্যন্ত)', 'Ord. X of 1984 / BD enhanced penalty'),
  pc('304B', 'Causing death by rash driving or riding on a public way', 'বেপরোয়া গাড়ি চালিয়ে মৃত্যু ঘটানোর শাস্তি (৩ বছর পর্যন্ত)', 'Inserted by Ord. II of 1982 & amended 1985'),
  pc('306', 'Abetment of suicide', 'আত্মহত্যায় প্ররোচনা দানের শাস্তি (১০ বছর পর্যন্ত কারাদণ্ড ও অর্থদণ্ড)'),
  pc('307', 'Attempt to murder', 'হত্যার চেষ্টার শাস্তি (১০ বছর পর্যন্ত বা জখম হলে যাবজ্জীবন)'),
  pc('308', 'Attempt to commit culpable homicide', 'অপরাধজনক নরহত্যার চেষ্টা'),
  pc('309', 'Attempt to commit suicide', 'আত্মহত্যার চেষ্টার শাস্তি'),
  pc('319', 'Hurt (bodily pain, disease or infirmity)', 'আঘাত বা জখমের (Hurt) সংজ্ঞা'),
  pc('320', 'Grievous hurt (8 specific categories including emasculation, permanent loss of sight/hearing, bone fracture)', 'গুরুতর আঘাতের (Grievous Hurt) সংজ্ঞা — হাড় ভাঙা, অঙ্গহানি, চোখ/কান নষ্ট ইত্যাদি'),
  pc('323', 'Punishment for voluntarily causing simple hurt (up to 1 year or fine)', 'স্বেচ্ছায় সাধারণ আঘাত বা মারধরের শাস্তি (১ বছর পর্যন্ত কারাদণ্ড বা অর্থদণ্ড)'),
  pc('324', 'Voluntarily causing hurt by dangerous weapons or means (up to 3 years)', 'ধারালো বা মারাত্মক অস্ত্র দ্বারা সাধারণ আঘাতের শাস্তি (৩ বছর পর্যন্ত)'),
  pc('325', 'Punishment for voluntarily causing grievous hurt (up to 7 years)', 'স্বেচ্ছায় গুরুতর আঘাতের শাস্তি (৭ বছর পর্যন্ত কারাদণ্ড ও অর্থদণ্ড)'),
  pc('326', 'Voluntarily causing grievous hurt by dangerous weapons or means (life or up to 10 years)', 'মারাত্মক অস্ত্র দ্বারা গুরুতর জখমের শাস্তি (যাবজ্জীবন বা ১০ বছর পর্যন্ত)'),
  pc('326A', 'Voluntarily causing grievous hurt in respect of both eyes, hand or face by acid etc. (Death/Life)', 'এসিড বা দাহ্য পদার্থে চোখ বা মুখমণ্ডল বিকৃতির শাস্তি (মৃত্যুদণ্ড বা যাবজ্জীবন)', 'Inserted in Bangladesh Penal Code; see also Acid Crime Control Act 2002'),
  pc('332', 'Voluntarily causing hurt to deter public servant from his duty', 'সরকারি কর্মচারীকে দায়িত্ব পালনে বাধা দিতে আঘাতের শাস্তি'),
  pc('337', 'Causing hurt by act endangering life or personal safety of others', 'অপরের জীবন বা নিরাপত্তা বিপন্ন করে আঘাত করার শাস্তি'),
  pc('338', 'Causing grievous hurt by act endangering life or personal safety of others', 'অপরের জীবন বিপন্ন করে গুরুতর আঘাত করার শাস্তি'),
  pc('338A', 'Causing grievous hurt by rash driving or riding on a public way', 'বেপরোয়া গাড়ি চালিয়ে গুরুতর আঘাত করার শাস্তি'),
  pc('341', 'Punishment for wrongful restraint (up to 1 month or fine)', 'অন্যায়ভাবে পথরোধ বা গতিরোধের শাস্তি'),
  pc('342', 'Punishment for wrongful confinement (up to 1 year or fine)', 'বেআইনিভাবে আটক রাখার শাস্তি (১ বছর পর্যন্ত কারাদণ্ড বা অর্থদণ্ড)'),
  pc('352', 'Punishment for assault or criminal force otherwise than on grave provocation', 'গুরুতর উসকানি ছাড়া হামলা বা বলপ্রয়োগের শাস্তি'),
  pc('353', 'Assault or criminal force to deter public servant from discharge of his duty', 'সরকারি কর্মচারীর দায়িত্ব পালনে বাধা দিতে হামলা বা বলপ্রয়োগ'),
  pc('354', 'Assault or criminal force to woman with intent to outrage her modesty', 'নারীর শ্লীলতাহানির উদ্দেশ্যে হামলা বা বলপ্রয়োগের শাস্তি (২ বছর পর্যন্ত)'),
  pc('363', 'Punishment for kidnapping (up to 7 years and fine)', 'অপহরণের (Kidnapping) শাস্তি (৭ বছর পর্যন্ত কারাদণ্ড ও অর্থদণ্ড)'),
  pc('364', 'Kidnapping or abducting in order to murder', 'হত্যার উদ্দেশ্যে অপহরণ বা গুম করার শাস্তি'),
  pc('364A', 'Kidnapping or abducting a person under the age of ten', '১০ বছরের কম বয়সী শিশুকে হত্যা বা ক্ষতির উদ্দেশ্যে অপহরণের শাস্তি'),
  pc('365', 'Kidnapping or abducting with intent secretly and wrongfully to confine person', 'গোপনে ও বেআইনিভাবে আটক রাখার উদ্দেশ্যে অপহরণের শাস্তি'),
  pc('366', 'Kidnapping, abducting or inducing woman to compel her marriage etc.', 'জোরপূর্বক বিয়ে বা অসৎ উদ্দেশ্যে নারীকে অপহরণ বা প্রলুব্ধ করা'),
  pc('375', 'Definition of Rape', 'ধর্ষণের সংজ্ঞা (বিশেষ আইনে Nari O Shishu Ain 2000 অগ্রাধিকার পায়)'),
  pc('376', 'Punishment for Rape', 'ধর্ষণের শাস্তি (নারী ও শিশু নির্যাতন দমন আইন ২০০০ অনুযায়ীও বিচার্য)'),
  pc('377', 'Unnatural offences', 'অস্বাভাবিক বা প্রকৃতিবিরুদ্ধ যৌন অপরাধ'),

  // Chapter XVII: Offences Against Property (Theft, Extortion, Robbery, Breach of Trust, Cheating, Trespass)
  pc('378', 'Definition of Theft', 'চুরির সংজ্ঞা (সম্মতি ছাড়া অসৎ উদ্দেশ্যে অস্থাবর সম্পত্তি সরিয়ে নেওয়া)'),
  pc('379', 'Punishment for theft (up to 3 years or fine, or both)', 'চুরির শাস্তি (৩ বছর পর্যন্ত কারাদণ্ড বা অর্থদণ্ড বা উভয় দণ্ড)'),
  pc('380', 'Theft in dwelling house, building, tent or vessel (up to 7 years)', 'বাসগৃহ বা ভবনে চুরির শাস্তি (৭ বছর পর্যন্ত কারাদণ্ড ও অর্থদণ্ড)'),
  pc('381', 'Theft by clerk or servant of property in possession of master (up to 7 years)', 'কর্মচারী বা ভৃত্য কর্তৃক মালিকের সম্পত্তি চুরির শাস্তি'),
  pc('383', 'Definition of Extortion', 'ভয়ভীতি প্রদর্শনের মাধ্যমে চাঁদাবাজি বা জোরপূর্বক আদায়ের সংজ্ঞা'),
  pc('384', 'Punishment for extortion (up to 3 years or fine, or both)', 'চাঁদাবাজির (Extortion) শাস্তি (৩ বছর পর্যন্ত কারাদণ্ড বা অর্থদণ্ড)'),
  pc('385', 'Putting person in fear of injury in order to commit extortion', 'চাঁদাবাজির উদ্দেশ্যে ক্ষতির ভয় দেখানোর শাস্তি'),
  pc('386', 'Extortion by putting a person in fear of death or grievous hurt (up to 10 years)', 'মৃত্যু বা গুরুতর জখমের ভয় দেখিয়ে চাঁদাবাজির শাস্তি'),
  pc('390', 'Definition of Robbery (Dasyuta)', 'দস্যুতার (Robbery) সংজ্ঞা (চুরি বা চাঁদাবাজির সাথে তাৎক্ষণিক সহিংসতা)'),
  pc('391', 'Definition of Dacoity (five or more persons jointly committing/attempting robbery)', 'ডাকাতির সংজ্ঞা (৫ বা ততোধিক ব্যক্তি মিলে দস্যুতা করলে)'),
  pc('392', 'Punishment for robbery (up to 10 years; highway at night up to 14 years)', 'দস্যুতার শাস্তি (১০ বছর পর্যন্ত; রাতে মহাসড়কে ১৪ বছর)'),
  pc('395', 'Punishment for dacoity (Imprisonment for life or up to 10 years)', 'ডাকাতির শাস্তি (যাবজ্জীবন বা ১০ বছর পর্যন্ত সশ্রম কারাদণ্ড ও অর্থদণ্ড)'),
  pc('396', 'Dacoity with murder (Death, life, or up to 10 years)', 'খুনসহ ডাকাতির শাস্তি (মৃত্যুদণ্ড বা যাবজ্জীবন কারাদণ্ড)'),
  pc('403', 'Dishonest misappropriation of property (up to 2 years)', 'অস্থাবর সম্পত্তি অসৎভাবে আত্মসাতের শাস্তি (২ বছর পর্যন্ত)'),
  pc('405', 'Definition of Criminal Breach of Trust', 'অপরাধজনক বিশ্বাসভঙ্গের (আমানত খেয়ানতের) সংজ্ঞা'),
  pc('406', 'Punishment for criminal breach of trust (up to 3 years or fine, or both)', 'বিশ্বাসভঙ্গ বা আমানত খেয়ানতের শাস্তি (৩ বছর পর্যন্ত কারাদণ্ড বা অর্থদণ্ড)'),
  pc('407', 'Criminal breach of trust by carrier, wharfinger or warehouse-keeper (up to 7 years)', 'পরিবহনকারী বা গুদামরক্ষকের বিশ্বাসভঙ্গের শাস্তি (৭ বছর পর্যন্ত)'),
  pc('408', 'Criminal breach of trust by clerk or servant (up to 7 years)', 'কর্মচারী বা কেরানি কর্তৃক বিশ্বাসভঙ্গ ও অর্থ/সম্পত্তি আত্মসাতের শাস্তি (৭ বছর পর্যন্ত)'),
  pc('409', 'Criminal breach of trust by public servant, or by banker, merchant or agent (Life or up to 10 years)', 'সরকারি কর্মচারী, ব্যাংকার, ব্যবসায়ী বা এজেন্ট কর্তৃক বিশ্বাসভঙ্গ ও অর্থ আত্মসাৎ (যাবজ্জীবন বা ১০ বছর)'),
  pc('411', 'Dishonestly receiving stolen property (up to 3 years)', 'চোরাই মাল জেনেশুনে গ্রহণ বা নিজ দখলে রাখার শাস্তি (৩ বছর পর্যন্ত)'),
  pc('415', 'Definition of Cheating', 'প্রতারণার (Cheating) সংজ্ঞা'),
  pc('417', 'Punishment for cheating (up to 1 year or fine, or both)', 'সাধারণ প্রতারণার শাস্তি (১ বছর পর্যন্ত কারাদণ্ড বা অর্থদণ্ড)'),
  pc('418', 'Cheating with knowledge that wrongful loss may ensue to person whose interest offender is bound to protect (up to 3 years)', 'দায়িত্বশীল পক্ষের ক্ষতি জেনে প্রতারণার শাস্তি (৩ বছর পর্যন্ত)'),
  pc('419', 'Punishment for cheating by personation (up to 3 years)', 'ছদ্মবেশ বা ভুয়া পরিচয় ধারণ করে প্রতারণার শাস্তি (৩ বছর পর্যন্ত)'),
  pc('420', 'Cheating and dishonestly inducing delivery of property (up to 7 years and fine)', 'প্রতারণা ও অসৎভাবে অর্থ, দলিল বা সম্পত্তি আদায়ের শাস্তি (৭ বছর পর্যন্ত ও অর্থদণ্ড)'),
  pc('425', 'Mischief (causing wrongful loss or destruction of property)', 'সম্পত্তির অনিষ্ট সাধন বা ধ্বংসের (Mischief) সংজ্ঞা'),
  pc('426', 'Punishment for mischief (up to 3 months or fine)', 'সম্পত্তি ক্ষতিগ্রস্ত করার শাস্তি (৩ মাস পর্যন্ত কারাদণ্ড বা অর্থদণ্ড)'),
  pc('427', 'Mischief causing damage to the amount of 50 Taka or upwards (up to 2 years)', '৫০ টাকা বা তদূর্ধ্ব মূল্যের সম্পত্তি ধ্বংসের শাস্তি (২ বছর পর্যন্ত)', 'Currency updated to Taka in Bangladesh'),
  pc('435', 'Mischief by fire or explosive substance with intent to cause damage (up to 7 years)', 'আগুন বা বিস্ফোরক দিয়ে সম্পত্তি ধ্বংসের শাস্তি (৭ বছর পর্যন্ত)'),
  pc('436', 'Mischief by fire or explosive substance with intent to destroy house etc. (Life or up to 10 years)', 'আগুন দিয়ে বসতঘর বা উপাসনালয় ধ্বংসের শাস্তি (যাবজ্জীবন বা ১০ বছর)'),
  pc('441', 'Definition of Criminal Trespass', 'অপরাধমূলক অনধিকার প্রবেশের সংজ্ঞা'),
  pc('442', 'Definition of House-Trespass', 'গৃহ-অনধিকার প্রবেশের সংজ্ঞা'),
  pc('447', 'Punishment for criminal trespass (up to 3 months or fine)', 'জমিতে বা সম্পত্তিতে বেআইনি অনধিকার প্রবেশের শাস্তি (৩ মাস পর্যন্ত বা অর্থদণ্ড)'),
  pc('448', 'Punishment for house-trespass (up to 1 year or fine)', 'বসতবাড়ি বা ভবনে অনধিকার প্রবেশের শাস্তি (১ বছর পর্যন্ত বা অর্থদণ্ড)'),
  pc('452', 'House-trespass after preparation for hurt, assault or wrongful restraint (up to 7 years)', 'আঘাত বা হামলার প্রস্তুতি নিয়ে ঘরে অনধিকার প্রবেশের শাস্তি (৭ বছর পর্যন্ত)'),
  pc('454', 'Lurking house-trespass or house-breaking in order to commit offence', 'দিনের বেলায় গোপনে বা তালা ভেঙে ঘরে প্রবেশের শাস্তি'),
  pc('457', 'Lurking house-trespass or house-breaking by night (up to 5/14 years)', 'রাতের বেলায় সিঁধ কেটে বা গোপনে ঘরে প্রবেশের শাস্তি'),

  // Chapter XVIII: Offences Relating to Documents & Forgery
  pc('463', 'Definition of Forgery', 'জালিয়াতির (Forgery) সংজ্ঞা (মিথ্যা দলিল বা ইলেকট্রনিক রেকর্ড তৈরি)'),
  pc('464', 'Making a false document', 'মিথ্যা বা ভুয়া দলিল তৈরি করার সংজ্ঞা'),
  pc('465', 'Punishment for forgery (up to 2 years or fine, or both)', 'দলিল জালিয়াতির সাধারণ শাস্তি (২ বছর পর্যন্ত কারাদণ্ড বা অর্থদণ্ড)'),
  pc('467', 'Forgery of valuable security, will, or authority to transfer land/money (Life or up to 10 years)', 'মূল্যবান দলিল, উইল, পাওয়ার অব অ্যাটর্নি বা জমি হস্তান্তর দলিল জালিয়াতি (যাবজ্জীবন বা ১০ বছর)'),
  pc('468', 'Forgery for purpose of cheating (up to 7 years and fine)', 'প্রতারণার উদ্দেশ্যে দলিল জালিয়াতির শাস্তি (৭ বছর পর্যন্ত কারাদণ্ড ও অর্থদণ্ড)'),
  pc('471', 'Using as genuine a forged document', 'জেনেশুনে জাল দলিলকে আসল হিসেবে ব্যবহার করার শাস্তি (জালকারীর সমান দণ্ড)'),
  pc('477A', 'Falsification of accounts by clerk, officer or servant (up to 7 years)', 'কর্মচারী বা কর্মকর্তা কর্তৃক হিসাবের খাতা জালিয়াতি বা কারসাজি (৭ বছর পর্যন্ত)'),

  // Chapter XX: Offences Relating to Marriage
  pc('493', 'Cohabitation caused by a man deceitfully inducing a belief of lawful marriage', 'আইনানুগ বিয়ের মিথ্যা বিশ্বাস জন্মিয়ে প্রতারণামূলক সহবাস (১০ বছর পর্যন্ত)'),
  pc('494', 'Marrying again during lifetime of husband or wife (Bigamy — up to 7 years)', 'স্বামী বা স্ত্রীর জীবদ্দশায় বেআইনি পুনর্বিবাহের শাস্তি (৭ বছর পর্যন্ত)'),
  pc('497', 'Adultery (up to 5 years)', 'ব্যভিচারের শাস্তি (৫ বছর পর্যন্ত)'),
  pc('498', 'Enticing or taking away or detaining with criminal intent a married woman', 'অসৎ উদ্দেশ্যে বিবাহিত নারীকে প্রলুব্ধ করে নিয়ে যাওয়া বা আটক রাখা'),

  // Chapter XXI: Defamation
  pc('499', 'Definition of Defamation', 'মানহানির (Defamation) সংজ্ঞা ও ১০টি ব্যতিক্রম'),
  pc('500', 'Punishment for defamation (up to 2 years simple imprisonment or fine)', 'মানহানির শাস্তি (২ বছর পর্যন্ত বিনাশ্রম কারাদণ্ড বা অর্থদণ্ড)'),
  pc('501', 'Printing or engraving matter known to be defamatory', 'জেনেশুনে মানহানিকর বিষয় মুদ্রণ বা প্রকাশ করার শাস্তি'),
  pc('502', 'Sale of printed or engraved substance containing defamatory matter', 'মানহানিকর মুদ্রিত সামগ্রী বিক্রয় করার শাস্তি'),

  // Chapter XXII & XXIII: Criminal Intimidation, Insult, Annoyance & Attempt
  pc('503', 'Definition of Criminal Intimidation', 'অপরাধমূলক ভীতি প্রদর্শন বা হুমকির সংজ্ঞা'),
  pc('504', 'Intentional insult with intent to provoke breach of the peace (up to 2 years)', 'শান্তি ভঙ্গের উসকানি দিতে ইচ্ছাকৃত অপমান বা গালিগালাজের শাস্তি'),
  pc('505', 'Statements conducing to public mischief / rumour', 'জনসাধারণের মধ্যে আতঙ্ক বা গুজব ছড়ানোর বিবৃতি'),
  pc('506', 'Punishment for criminal intimidation (2 yrs; threat to cause death/grievous hurt up to 7 yrs)', 'ভয়ভীতি বা প্রাণনাশের হুমকি প্রদানের শাস্তি (২ বছর; প্রাণনাশের হুমকিতে ৭ বছর পর্যন্ত)'),
  pc('507', 'Criminal intimidation by an anonymous communication', 'বেনামি চিঠি বা অজ্ঞাত মাধ্যমে হুমকি প্রদানের শাস্তি'),
  pc('509', 'Word, gesture or act intended to insult the modesty of a woman (Eve-teasing — up to 1 year)', 'নারীর শ্লীলতাহানি বা উত্ত্যক্ত করার উদ্দেশ্যে কটূক্তি বা অঙ্গভঙ্গি (১ বছর পর্যন্ত)'),
  pc('511', 'Punishment for attempting to commit offences punishable with life or imprisonment', 'অপরাধ সংঘটনের চেষ্টার (Attempt) শাস্তি (সর্বোচ্চ দণ্ডের অর্ধেক পর্যন্ত)'),

  // ===== COMPANION BANGLADESH STATUTES COMMONLY FILED IN COURT =====
  // Negotiable Instruments Act, 1881 (Act XXVI of 1881 — Cheque Dishonour Complete Suite)
  {
    act: 'Negotiable Instruments Act, 1881',
    actBn: 'হস্তান্তরযোগ্য দলিল আইন, ১৮৮১ (এনআই অ্যাক্ট)',
    section: '118',
    titleEn: 'Presumptions as to negotiable instruments (Consideration, date, acceptance & holder in due course)',
    titleBn: 'হস্তান্তরযোগ্য দলিল সংক্রান্ত আইনি অনুমান (বিনিময়মূল্য, তারিখ ও বৈধ ধারক)',
  },
  {
    act: 'Negotiable Instruments Act, 1881',
    actBn: 'হস্তান্তরযোগ্য দলিল আইন, ১৮৮১ (চেক ডিসঅনার)',
    section: '138',
    titleEn: 'Dishonour of cheque for insufficiency of funds or exceeded arrangement (up to 1 yr & up to 3x cheque amount; 6m presentation → 30d notice → 30d wait)',
    titleBn: 'পর্যাপ্ত তহবিল না থাকায় চেক প্রত্যাখ্যান (ডিসঅনার) মামলা (১ বছর পর্যন্ত কারাদণ্ড ও চেকে উল্লিখিত অর্থের তিনগুণ পর্যন্ত জরিমানা; ৬ মাস মেয়াদ → ৩০ দিনে নোটিশ → ৩০ দিন অপেক্ষা)',
    amendmentNote: 'Amended by Act XVII of 2000 & Act III of 2006 (Sessions Court exclusive trial)',
  },
  {
    act: 'Negotiable Instruments Act, 1881',
    actBn: 'হস্তান্তরযোগ্য দলিল আইন, ১৮৮১ (এনআই অ্যাক্ট)',
    section: '138(1A)',
    titleEn: 'Manner of serving Demand Notice (hand delivery with receipt, registered post AD, or widely circulated Bengali daily newspaper)',
    titleBn: 'লিখিত ডিমান্ড নোটিশ জারির বাধ্যতামূলক পদ্ধতি (রসিদসহ সরাসরি, রেজিস্টার্ড ডাক এডি, অথবা বহুল প্রচারিত জাতীয় বাংলা দৈনিকে বিজ্ঞপ্তি)',
    amendmentNote: 'Inserted by Act XVII of 2000',
  },
  {
    act: 'Negotiable Instruments Act, 1881',
    actBn: 'হস্তান্তরযোগ্য দলিল আইন, ১৮৮১ (এনআই অ্যাক্ট)',
    section: '138(2)',
    titleEn: 'Payment of cheque amount to payee out of realised fine imposed on accused',
    titleBn: 'দণ্ডিত আসামির নিকট থেকে আদায়কৃত জরিমানা হতে চেকের সমপরিমাণ অর্থ প্রাপককে পরিশোধ',
  },
  {
    act: 'Negotiable Instruments Act, 1881',
    actBn: 'হস্তান্তরযোগ্য দলিল আইন, ১৮৮১ (এনআই অ্যাক্ট)',
    section: '138A',
    titleEn: 'Restriction in respect of appeal: Mandatory deposit of at least 50% of dishonoured cheque amount before filing appeal',
    titleBn: 'আপিলের ক্ষেত্রে শর্ত: সাজার বিরুদ্ধে আপিল দায়েরের পূর্বে চেকের অর্থের ন্যূনতম ৫০% আদালতে জমা দেওয়া বাধ্যতামূলক',
    amendmentNote: 'Inserted by Act XVII of 2000',
  },
  {
    act: 'Negotiable Instruments Act, 1881',
    actBn: 'হস্তান্তরযোগ্য দলিল আইন, ১৮৮১ (এনআই অ্যাক্ট)',
    section: '139',
    titleEn: 'Presumption in favour of holder that cheque was received for discharge of debt or liability',
    titleBn: 'চেকধারীর পক্ষে অনুমান: চেকটি বৈধ ঋণ বা দায় পরিশোধের জন্যই প্রদত্ত হয়েছে',
  },
  {
    act: 'Negotiable Instruments Act, 1881',
    actBn: 'হস্তান্তরযোগ্য দলিল আইন, ১৮৮১ (এনআই অ্যাক্ট)',
    section: '140',
    titleEn: 'Offences by companies (Liability of Directors / Managing Agents / Authorized Signatories)',
    titleBn: 'কোম্পানি কর্তৃক চেক ডিসঅনার অপরাধ (পরিচালক ও দায়িত্বপ্রাপ্ত কর্মকর্তাদের দায়বদ্ধতা)',
  },
  {
    act: 'Negotiable Instruments Act, 1881',
    actBn: 'হস্তান্তরযোগ্য দলিল আইন, ১৮৮১ (এনআই অ্যাক্ট)',
    section: '141',
    titleEn: 'Cognizance of offences: Written complaint by payee within 1 month (30d) of cause of action; Sessions Court tries offence',
    titleBn: 'অপরাধ আমলে গ্রহণ: কারণ উদ্ভবের ১ মাসের (৩০ দিন) মধ্যে লিখিত নালিশি মামলা (CR); বিচার করবেন দায়রা জজ আদালত',
    amendmentNote: 'Amended by Act III of 2006 (exclusive Sessions trial jurisdiction)',
  },
  // Code of Criminal Procedure, 1898
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '107/117(c)',
    titleEn: 'Security for keeping the peace (Executive Magistrate Bond)',
    titleBn: 'শান্তি রক্ষার মুচলেকা ও নির্বাহী ম্যাজিস্ট্রেটের কার্যধারা',
  },
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '144',
    titleEn: 'Power to issue order in urgent cases of nuisance or apprehended danger',
    titleBn: 'জরুরি উপদ্রব বা আশঙ্কাজনক বিপদে ১৪৪ ধারায় নিষেধাজ্ঞা জারি',
  },
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '145',
    titleEn: 'Dispute concerning land or water likely to cause breach of peace (Possession proceeding)',
    titleBn: 'জমি বা জলমহাল দখল নিয়ে শান্তি ভঙ্গের আশঙ্কায় মামলা',
  },
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '154',
    titleEn: 'Information in cognizable cases (FIR / Ejahar recording at Thana)',
    titleBn: 'আমলযোগ্য অপরাধের প্রাথমিক তথ্য বা থানায় এজাহার (FIR) দায়ের',
  },
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '200',
    titleEn: 'Examination of complainant on oath (CR Petition Filing)',
    titleBn: 'ম্যাজিস্ট্রেট কর্তৃক ফরিয়াদির জবানবন্দি গ্রহণ (সিআর মামলা দায়ের)',
  },
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '241A / 265C',
    titleEn: 'Discharge of accused when charge is groundless',
    titleBn: 'অভিযোগ ভিত্তিহীন হলে আসামিকে অব্যাহতি প্রদান',
  },
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '497 / 498',
    titleEn: 'Bail in non-bailable cases & Anticipatory / Sessions Bail',
    titleBn: 'অ-জামিনযোগ্য মামলায় জামিন ও আগাম/দায়রা জামিন আবেদন',
  },
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '526',
    titleEn: 'High Court / Sessions power to transfer criminal case',
    titleBn: 'ফৌজদারি মামলা অন্য আদালতে বদলি বা স্থানান্তরের আবেদন',
  },
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '561A',
    titleEn: 'Inherent power of High Court Division (Quashment of criminal proceedings)',
    titleBn: 'হাইকোর্ট বিভাগের অন্তর্নিহিত ক্ষমতায় মামলা বাতিল (কোয়াশমেন্ট)',
  },
  // Code of Civil Procedure, 1908 & Specific Relief Act, 1877
  {
    act: 'Code of Civil Procedure, 1908',
    actBn: 'দেওয়ানি কার্যবিধি, ১৯০৮ (CPC)',
    section: 'Order XXXIX R.1 & 2',
    titleEn: 'Temporary Injunction & Status Quo Petition',
    titleBn: 'অস্থায়ী নিষেধাজ্ঞা ও স্থিতাবস্থা প্রার্থনার দরখাস্ত',
  },
  {
    act: 'Code of Civil Procedure, 1908',
    actBn: 'দেওয়ানি কার্যবিধি, ১৯০৮ (CPC)',
    section: 'Order VII R.11',
    titleEn: 'Rejection of Plaint',
    titleBn: 'আরজি খারিজ বা প্রত্যাখ্যানের আবেদন',
  },
  {
    act: 'Code of Civil Procedure, 1908',
    actBn: 'দেওয়ানি কার্যবিধি, ১৯০৮ (CPC)',
    section: '151',
    titleEn: 'Inherent powers of Civil Court to make orders necessary for ends of justice',
    titleBn: 'ন্যায়বিচারের স্বার্থে দেওয়ানি আদালতের অন্তর্নিহিত ক্ষমতা',
  },
  {
    act: 'Specific Relief Act, 1877',
    actBn: 'সুনির্দিষ্ট প্রতিকার আইন, ১৮৭৭',
    section: '8 / 9',
    titleEn: 'Recovery of specific immovable property (Title / Dispossession within 6 months)',
    titleBn: 'স্থাবর সম্পত্তির দখল পুনরুদ্ধার ও স্বত্ব সাব্যস্তের মোকদ্দমা',
  },
  {
    act: 'Specific Relief Act, 1877',
    actBn: 'সুনির্দিষ্ট প্রতিকার আইন, ১৮৭৭',
    section: '39',
    titleEn: 'Cancellation of void or voidable instruments / deeds',
    titleBn: 'বাতিলযোগ্য বা জাল দলিল বাতিলের মোকদ্দমা',
  },
  {
    act: 'Specific Relief Act, 1877',
    actBn: 'সুনির্দিষ্ট প্রতিকার আইন, ১৮৭৭',
    section: '42',
    titleEn: 'Declaratory Suit (Declaration of legal character or right to property)',
    titleBn: 'স্বত্ব বা আইনগত অধিকার ঘোষণামূলক (ডিক্লারেটরি) মোকদ্দমা',
  },
  {
    act: 'Specific Relief Act, 1877',
    actBn: 'সুনির্দিষ্ট প্রতিকার আইন, ১৮৭৭',
    section: '54',
    titleEn: 'Perpetual / Permanent Injunction',
    titleBn: 'চিরস্থায়ী নিষেধাজ্ঞার মোকদ্দমা',
  },
  // Artha Rin Adalat Ain, 2003
  {
    act: 'Artha Rin Adalat Ain, 2003',
    actBn: 'অর্থ ঋণ আদালত আইন, ২০০৩',
    section: '5 / 8',
    titleEn: 'Filing of Money Loan Recovery Suit by Bank / Financial Institution',
    titleBn: 'ব্যাংক বা আর্থিক প্রতিষ্ঠান কর্তৃক ঋণ আদায়ের অর্থ ঋণ মামলা দায়ের',
  },
  {
    act: 'Artha Rin Adalat Ain, 2003',
    actBn: 'অর্থ ঋণ আদালত আইন, ২০০৩',
    section: '33 / 34',
    titleEn: 'Auction sale & Execution (Jari) of decree including civil detention',
    titleBn: 'ডিক্রি জারি, নিলাম বিক্রয় ও দেওয়ানি আটকাদেশ',
  },
  // Companies Act, 1994
  {
    act: 'Companies Act, 1994',
    actBn: 'কোম্পানি আইন, ১৯৯৪',
    section: '81 / 85',
    titleEn: 'Condonation of delay for holding AGM / Statutory Meeting (HCD Petition)',
    titleBn: 'এজিএম (AGM) বিলম্ব মওকুফ ও সময় বর্ধিতকরণের জন্য হাইকোর্টে আবেদন',
  },
  {
    act: 'Companies Act, 1994',
    actBn: 'কোম্পানি আইন, ১৯৯৪',
    section: '233',
    titleEn: 'Protection of minority shareholders against oppression or mismanagement',
    titleBn: 'সংখ্যালঘু শেয়ারহোল্ডারদের স্বার্থ সুরক্ষা ও অব্যবস্থাপনা প্রতিরোধের আবেদন',
  },
  // ACC & Special Laws
  {
    act: 'Anti-Corruption Commission Act, 2004',
    actBn: 'দুর্নীতি দমন কমিশন আইন, ২০০৪',
    section: '26 / 27',
    titleEn: 'Non-submission / false wealth statement & possession of illegal wealth beyond known income',
    titleBn: 'সম্পদ বিবরণী দাখিলে ব্যর্থতা/মিথ্যা তথ্য ও জ্ঞাত আয় বহির্ভূত সম্পদ অর্জন',
  },
  {
    act: 'Prevention of Corruption Act, 1947',
    actBn: 'দুর্নীতি প্রতিরোধ আইন, ১৯৪৭',
    section: '5(2)',
    titleEn: 'Criminal misconduct by public servant',
    titleBn: 'সরকারি কর্মচারীর অপরাধমূলক অসদাচরণ (দুদক মামলা)',
  },
  {
    act: 'Nari O Shishu Nirjatan Daman Ain, 2000',
    actBn: 'নারী ও শিশু নির্যাতন দমন আইন, ২০০০',
    section: '11(ga) / 9',
    titleEn: 'Assault/hurt for dowry (11(ga)) or Rape/Sexual oppression (9)',
    titleBn: 'যৌতুকের জন্য নির্যাতন ১১(গ) বা ধর্ষণ/যৌন পীড়ন (ধারা ৯)',
  },
  {
    act: 'Constitution of Bangladesh',
    actBn: 'গণপ্রজাতন্ত্রী বাংলাদেশের সংবিধান',
    section: 'Art. 102',
    titleEn: 'Writ Jurisdiction of High Court Division (Enforcement of Fundamental Rights & Judicial Review)',
    titleBn: 'মৌলিক অধিকার বলবৎ ও বিচারিক পর্যালোচনার জন্য হাইকোর্ট বিভাগে রিট পিটিশন',
  },
  // Additional Key CrPC 1898 Procedural Sections
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '164',
    titleEn: 'Recording of confessional statement or witness statement by Magistrate',
    titleBn: 'ম্যাজিস্ট্রেট কর্তৃক স্বীকারোক্তিমূলক বা সাক্ষীর জবানবন্দি লিপিবদ্ধকরণ',
  },
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '173',
    titleEn: 'Report of police officer on completion of investigation (Charge Sheet / Final Report)',
    titleBn: 'তদন্ত শেষে পুলিশ প্রতিবেদন (চার্জশিট / চূড়ান্ত প্রতিবেদন)',
  },
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '242 / 265D',
    titleEn: 'Framing of formal charge in Magistrate / Sessions Court trial',
    titleBn: 'ম্যাজিস্ট্রেট বা দায়রা আদালতে অভিযোগ গঠন (চার্জ ফ্রেমিং)',
  },
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '342',
    titleEn: 'Power to examine the accused after prosecution evidence',
    titleBn: 'রাষ্ট্রপক্ষের সাক্ষ্য শেষে আসামির সাফাই ও জবানবন্দি গ্রহণ',
  },
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '408 / 410',
    titleEn: 'Criminal Appeal from Magistrate / Sessions conviction or order',
    titleBn: 'ম্যাজিস্ট্রেট বা দায়রা আদালতের দণ্ড/আদেশের বিরুদ্ধে ফৌজদারি আপিল',
  },
  {
    act: 'Code of Criminal Procedure, 1898',
    actBn: 'ফৌজদারি কার্যবিধি, ১৮৯৮ (CrPC)',
    section: '435 / 439',
    titleEn: 'Criminal Revision before Sessions Judge / High Court Division',
    titleBn: 'দায়রা জজ বা হাইকোর্ট বিভাগে ফৌজদারি রিভিশন',
  },
  // Additional CPC 1908, Evidence Act 1872 (2022 Amendment) & Limitation Act 1908
  {
    act: 'Code of Civil Procedure, 1908',
    actBn: 'দেওয়ানি কার্যবিধি, ১৯০৮ (CPC)',
    section: '96 / 100',
    titleEn: 'Appeal from original decree (First Appeal) / Second Appeal',
    titleBn: 'মূল ডিক্রির বিরুদ্ধে দেওয়ানি আপিল (ফার্স্ট / সেকেন্ড আপিল)',
  },
  {
    act: 'Code of Civil Procedure, 1908',
    actBn: 'দেওয়ানি কার্যবিধি, ১৯০৮ (CPC)',
    section: '115',
    titleEn: 'Civil Revision before District Judge / High Court Division',
    titleBn: 'জেলা জজ বা হাইকোর্ট বিভাগে দেওয়ানি রিভিশন',
  },
  {
    act: 'Code of Civil Procedure, 1908',
    actBn: 'দেওয়ানি কার্যবিধি, ১৯০৮ (CPC)',
    section: 'Order IX R.9 / R.13',
    titleEn: 'Restoration of dismissed suit / Setting aside ex-parte decree',
    titleBn: 'খারিজ মোকদ্দমা পুনরুজ্জীবন বা একতরফা ডিক্রি রদের আবেদন',
  },
  {
    act: 'Code of Civil Procedure, 1908',
    actBn: 'দেওয়ানি কার্যবিধি, ১৯০৮ (CPC)',
    section: 'Order XXI',
    titleEn: 'Execution of decrees and orders (Jari proceeding)',
    titleBn: 'দেওয়ানি ডিক্রি বা আদেশ জারি কার্যকর করার কার্যধারা',
  },
  {
    act: 'Evidence Act, 1872',
    actBn: 'সাক্ষ্য আইন, ১৮৭২ (২০২২ ডিজিটাল সংশোধনীসহ)',
    section: '3 / 65B',
    titleEn: 'Admissibility of electronic & digital records / evidence (CCTV, call records, WhatsApp, email)',
    titleBn: 'ডিজিটাল বা ইলেকট্রনিক সাক্ষ্য/রেকর্ড (সিসিটিভি, কললিস্ট, হোয়াটসঅ্যাপ, ইমেইল) আদালতে গ্রহণযোগ্যতা',
    amendmentNote: 'Evidence (Amendment) Act, 2022',
  },
  {
    act: 'Evidence Act, 1872',
    actBn: 'সাক্ষ্য আইন, ১৮৭২',
    section: '45',
    titleEn: 'Opinion of experts (Handwriting, signature, forensic, fingerprint, digital)',
    titleBn: 'বিশেষজ্ঞের মতামত (হস্তাক্ষর, স্বাক্ষর, ফরেনসিক ও ডিজিটাল পরীক্ষা)',
  },
  {
    act: 'Limitation Act, 1908',
    actBn: 'তামাদি আইন, ১৯০৮',
    section: '5',
    titleEn: 'Extension of prescribed period / Condonation of delay on sufficient cause (Appeals & Misc.)',
    titleBn: 'উপযুক্ত কারণ প্রদর্শনে আপিল বা আবেদনের তামাদি বিলম্ব মওকুফ',
  },
  {
    act: 'Limitation Act, 1908',
    actBn: 'তামাদি আইন, ১৯০৮',
    section: '12',
    titleEn: 'Exclusion of time requisite for obtaining certified copy of judgment / decree / order',
    titleBn: 'রায়/ডিক্রি/আদেশের নকল (সার্টিফাইড কপি) তুলতে ব্যয়িত সময় তামাদি থেকে বাদ',
  },
  // Tax, VAT, RJSC Companies, Artha Rin, Labour, Arbitration, Property & Family
  {
    act: 'Income Tax Act, 2023',
    actBn: 'আয়কর আইন, ২০২৩',
    section: '166 / 264',
    titleEn: 'Annual Income Tax Return filing (Sec. 166) & Mandatory Proof of Submission of Return / PSR (Sec. 264)',
    titleBn: 'বার্ষিক আয়কর রিটার্ন দাখিল (ধারা ১৬৬) ও বাধ্যতামূলক PSR (ধারা ২৬৪)',
  },
  {
    act: 'VAT & SD Act, 2012',
    actBn: 'মূল্য সংযোজন কর ও সম্পূরক শুল্ক আইন, ২০১২',
    section: '64 / 85',
    titleEn: 'Monthly Mushak-9.1 VAT Return (due 15th) & late-filing penalty/interest (BDT 10,000 + 1%/mo)',
    titleBn: 'মাসিক মূসক-৯.১ রিটার্ন (প্রতি মাসের ১৫ তারিখ) ও বিলম্ব জরিমানা/সুদ',
  },
  {
    act: 'Companies Act, 1994',
    actBn: 'কোম্পানি আইন, ১৯৯৪',
    section: '36 / 190',
    titleEn: 'Schedule X Annual Return (AGM + 21d) & Audited Accounts filing at RJSC (AGM + 30d)',
    titleBn: 'শিডিউল-এক্স বার্ষিক রিটার্ন (এজিএম+২১ দিন) ও নিরীক্ষিত হিসাব দাখিল (এজিএম+৩০ দিন)',
  },
  {
    act: 'Companies Act, 1994',
    actBn: 'কোম্পানি আইন, ১৯৯৪',
    section: '115',
    titleEn: 'Form XII — Register of Directors / Managers change filing at RJSC within 14 days',
    titleBn: 'ফর্ম-XII: পরিচালক/কর্মকর্তা পরিবর্তনের ১৪ দিনের মধ্যে আরজেএসসি-তে দাখিল',
  },
  {
    act: 'Artha Rin Adalat Ain, 2003',
    actBn: 'অর্থ ঋণ আদালত আইন, ২০০৩',
    section: '22 / 41',
    titleEn: 'Mandatory Mediation / ADR (Sec. 22) & Appeal within 60d on 50% decree deposit (Sec. 41)',
    titleBn: 'বাধ্যতামূলক মধ্যস্থতা/ADR (ধারা ২২) ও ৫০% জমায় ৬০ দিনের মধ্যে আপিল (ধারা ৪১)',
  },
  {
    act: 'Bangladesh Labour Act, 2006',
    actBn: 'বাংলাদেশ শ্রম আইন, ২০০৬',
    section: '26 / 123 / 213',
    titleEn: 'Termination/notice pay (Sec. 26), Wages within 7 working days (Sec. 123) & Labour Court petition (Sec. 213)',
    titleBn: 'চাকরি অবসান/নোটিশ পে (ধারা ২৬), ৭ কর্মদিবসে মজুরি পরিশোধ (ধারা ১২৩) ও শ্রম আদালতে মামলা (ধারা ২১৩)',
  },
  {
    act: 'Arbitration Act, 2001',
    actBn: 'সালিসি আইন, ২০০১',
    section: '7A / 42',
    titleEn: 'Interim measures by Court (Sec. 7A) & Setting aside arbitral award within 60 days (Sec. 42)',
    titleBn: 'আদালতের অন্তর্বর্তীকালীন আদেশ (ধারা ৭ক) ও ৬০ দিনে রোয়েদাদ বাতিলের আবেদন (ধারা ৪২)',
  },
  {
    act: 'Transfer of Property Act, 1882',
    actBn: 'সম্পত্তি হস্তান্তর আইন, ১৮৮২',
    section: '106',
    titleEn: 'Duration & Notice to quit tenancy (15 days monthly / 6 months yearly-manufacturing)',
    titleBn: 'ভাড়া চুক্তি অবসানের নোটিশ (মাসিক ভাড়ায় ১৫ দিন / বার্ষিক বা কারখানায় ৬ মাস)',
  },
  {
    act: 'Registration Act, 1908',
    actBn: 'নিবন্ধন আইন, ১৯০৮',
    section: '17',
    titleEn: 'Documents of which registration is compulsory (Sale deed, gift, lease >1 yr, power of attorney)',
    titleBn: 'বাধ্যতামূলক নিবন্ধনযোগ্য দলিল (বিক্রয় কবলা, হেবা, ১ বছরের অধিক ইজারা ইত্যাদি)',
  },
  {
    act: 'Contract Act, 1872',
    actBn: 'চুক্তি আইন, ১৮৭২',
    section: '73 / 74',
    titleEn: 'Compensation for loss/damage caused by breach of contract & liquidated damages',
    titleBn: 'চুক্তি ভঙ্গের ক্ষতিপূরণ ও নির্ধারিত জরিমানা আদায়',
  },
  {
    act: 'Family Courts Act, 2023',
    actBn: 'পারিবারিক আদালত আইন, ২০২৩',
    section: '5',
    titleEn: 'Jurisdiction: Dissolution of marriage, restitution, dower (denmohor), maintenance & guardianship',
    titleBn: 'পারিবারিক আদালতের এখতিয়ার: তালাক, দেনমোহর, ভরণপোষণ, দাম্পত্য অধিকার ও সন্তানের অভিভাবকত্ব',
  },
];

export function searchStatutorySections(
  query: string,
  customSuggestions: Array<{ act_name?: string; code: string; title_en?: string; title_bn?: string }> = []
): BdLegalSectionDef[] {
  const q = (query || '').trim().toLowerCase();
  const merged: BdLegalSectionDef[] = [
    ...customSuggestions
      .filter((s) => s.code)
      .map((s) => ({
        act: s.act_name || 'Custom Law / Act',
        actBn: s.act_name || 'কাস্টম আইন',
        section: s.code,
        titleEn: s.title_en || s.code,
        titleBn: s.title_bn || s.title_en || s.code,
      })),
    ...BD_STATUTORY_SECTIONS,
  ];
  // Deduplicate by act + section
  const seen = new Set<string>();
  const unique: BdLegalSectionDef[] = [];
  for (const item of merged) {
    const key = `${item.act.toLowerCase()}::${item.section.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  if (!q) return unique.slice(0, 30);

  // Exact or prefix section number match prioritized first
  const exactSec: BdLegalSectionDef[] = [];
  const otherMatches: BdLegalSectionDef[] = [];
  for (const s of unique) {
    const secLow = s.section.toLowerCase();
    const haystack = `${s.act} ${s.actBn} ${s.section} ${s.titleEn} ${s.titleBn}`.toLowerCase();
    if (!haystack.includes(q)) continue;
    if (secLow === q || secLow.startsWith(q)) {
      exactSec.push(s);
    } else {
      otherMatches.push(s);
    }
  }
  return [...exactSec, ...otherMatches].slice(0, 40);
}

export function resolveSectionMeanings(
  item: LegalSectionItem,
  customSuggestions: Array<{ act_name?: string; code: string; title_en?: string; title_bn?: string }> = []
): { act: string; actBn: string; section: string; titleEn: string; titleBn: string; amendmentNote?: string } {
  const cleanAct = (item.act || '').trim();
  const cleanSec = (item.section || '').trim();
  const customMatch = customSuggestions.find(
    (s) =>
      s.code.toLowerCase() === cleanSec.toLowerCase() &&
      (!cleanAct || (s.act_name || '').toLowerCase() === cleanAct.toLowerCase())
  );
  const staticMatch = BD_STATUTORY_SECTIONS.find(
    (s) =>
      s.section.toLowerCase() === cleanSec.toLowerCase() &&
      (!cleanAct || s.act.toLowerCase() === cleanAct.toLowerCase())
  );
  return {
    act: cleanAct || staticMatch?.act || customMatch?.act_name || PENAL_CODE_ACT,
    actBn: staticMatch?.actBn || customMatch?.act_name || cleanAct || PENAL_CODE_ACT_BN,
    section: cleanSec,
    titleEn: (item.titleEn || '').trim() || customMatch?.title_en || staticMatch?.titleEn || '',
    titleBn: (item.titleBn || '').trim() || customMatch?.title_bn || staticMatch?.titleBn || '',
    amendmentNote: staticMatch?.amendmentNote,
  };
}

export function parseLegalSectionsJson(raw?: string | null): LegalSectionItem[] {
  if (!raw || !raw.trim() || raw.trim() === '[]') return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x) => x && String(x.section || '').trim())
      .map((x) => ({
        act: String(x.act || PENAL_CODE_ACT).trim(),
        section: String(x.section || '').trim(),
        titleEn: x.titleEn ? String(x.titleEn).trim() : '',
        titleBn: x.titleBn ? String(x.titleBn).trim() : '',
      }));
  } catch {
    return [];
  }
}
