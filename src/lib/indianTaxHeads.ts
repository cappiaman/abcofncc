// ==============================================================================
// INDIAN STATUTORY ACCOUNTING HEADS & FINANCIAL YEAR HELPERS (CA / ITR / GST)
// ==============================================================================

import { Expense } from '../types';

export interface IndianTaxHeadInfo {
  tallyHead: string;
  itrSection: string;
  complianceNote: string;
}

const CATEGORY_TO_TAX_HEAD: Record<string, IndianTaxHeadInfo> = {
  Metro: {
    tallyHead: 'Conveyance & Local Travelling Expenses',
    itrSection: 'Sec. 37(1) Business Expense',
    complianceNote: 'Exempt from GST ITC (Public Metro Transport)',
  },
  'Rickshaw / Auto / Cab': {
    tallyHead: 'Conveyance & Local Travelling Expenses',
    itrSection: 'Sec. 37(1) Business Expense',
    complianceNote: 'Cab / Auto Duty Travel',
  },
  Travel: {
    tallyHead: 'Freight, Logistics, Porter & Travelling Expenses',
    itrSection: 'Sec. 37(1) / Sec. 194C Aggregate Check',
    complianceNote: 'Verify Sec. 194C TDS if single payment > ₹30k or annual > ₹1L',
  },
  'Food & Tea': {
    tallyHead: 'Staff Welfare & Office Refreshments',
    itrSection: 'Sec. 37(1) Staff Welfare',
    complianceNote: 'Business Staff Welfare / Refreshments',
  },
  'Fuel / Vehicle': {
    tallyHead: 'Vehicle Running, Fuel & Maintenance',
    itrSection: 'Sec. 37(1) Motor Car / Transport',
    complianceNote: 'Verify logbook / official duty usage',
  },
  'Office & Operations': {
    tallyHead: 'Printing, Stationery, Courier & Office Admin',
    itrSection: 'Sec. 37(1) Admin Overheads',
    complianceNote: 'Tax invoice eligible for GST ITC where applicable',
  },
  'Supplies & Materials': {
    tallyHead: 'Purchases, Consumables & Site Hardware',
    itrSection: 'Direct / Site Purchases (37(1))',
    complianceNote: 'Collect GST Tax Invoice for ITC claim in GSTR-3B',
  },
  'Client Entertainment': {
    tallyHead: 'Business Promotion & Client Hospitality',
    itrSection: 'Sec. 37(1) Business Promotion',
    complianceNote: 'Specify client / project reference for audit',
  },
  'Petty Cash': {
    tallyHead: 'Petty Cash & Site Imprest Expenses',
    itrSection: 'Sec. 37(1) / Sec. 40A(3) Check',
    complianceNote: 'Cash disbursements subject to ₹10,000/day limit u/s 40A(3)',
  },
};

export function mapToIndianTaxHead(category: string): IndianTaxHeadInfo {
  return (
    CATEGORY_TO_TAX_HEAD[category] || {
      tallyHead: `Misc. Administrative Expenses (${category || 'General'})`,
      itrSection: 'Sec. 37(1) General Business Expense',
      complianceNote: 'Keep original bill & approval voucher',
    }
  );
}

/**
 * Indian Income Tax Financial Year: April 1 -> March 31 (e.g. FY 2026-27)
 */
export function getIndianFinancialYear(dateStr: string): string {
  const parts = (dateStr || '').split('-');
  const yr = parseInt(parts[0] || '', 10);
  const mo = parseInt(parts[1] || '', 10);
  if (isNaN(yr) || isNaN(mo)) return 'FY Current';
  const startYr = mo >= 4 ? yr : yr - 1;
  return `FY ${startYr}-${String(startYr + 1).slice(-2)}`;
}

export function isSection40A3CashRisk(exp: Expense): boolean {
  const cashMode =
    exp.payment_type === 'Cash' ||
    exp.payment_type === 'Petty Cash' ||
    exp.paid_from === 'Personal Cash' ||
    exp.paid_from === 'Company Petty Cash';
  return cashMode && Number(exp.amount) > 10000;
}
