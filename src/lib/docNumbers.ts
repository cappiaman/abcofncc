// ==============================================================================
// SEQUENTIAL YEAR-BASED DOCUMENT NUMBERING (Prefix + Year + Remembered Counter)
// Supports: Expense Slips, Payment Slips, Salary Slips, CA Statutory Reports
// ==============================================================================

import { DocumentSequenceConfig, DocumentSequenceType } from '../types';
import { supabase } from './supabase';

export function computeYearKey(dateStr: string, yearMode: 'cal_year' | 'fin_year'): string {
  const clean = (dateStr || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const parts = clean.split('-');
  const yr = parseInt(parts[0] || String(new Date().getFullYear()), 10);
  const mo = parseInt(parts[1] || String(new Date().getMonth() + 1), 10);
  if (yearMode === 'fin_year') {
    const startYr = mo >= 4 ? yr : yr - 1;
    return `${startYr}-${String(startYr + 1).slice(-2)}`;
  }
  return String(yr);
}

export function formatPreviewNextDocNumber(
  seq: DocumentSequenceConfig,
  companyCode = 'CO1',
  dateStr = new Date().toISOString().slice(0, 10)
): string {
  const yearKey = computeYearKey(dateStr, seq.year_mode);
  const co = (companyCode || '').trim().toUpperCase();
  const counterKey = seq.include_company_code && co ? `${co}:${yearKey}` : `ALL:${yearKey}`;
  const counters = seq.year_counters || {};
  const lastForKey =
    typeof counters[counterKey] === 'number'
      ? counters[counterKey]
      : seq.last_year_key === yearKey
      ? Number(seq.last_number || 0)
      : 0;
  const nextNum = Math.max(0, lastForKey) + 1;
  const padded = String(nextNum).padStart(Math.max(2, seq.padding || 4), '0');
  const parts = [seq.prefix.trim().toUpperCase()];
  if (seq.include_company_code && co) parts.push(co);
  parts.push(yearKey, padded);
  return parts.join(seq.separator || '/');
}

export async function fetchDocumentSequences(): Promise<DocumentSequenceConfig[]> {
  const { data, error } = await supabase
    .from('document_sequences')
    .select('*')
    .order('id');
  if (error || !data) return [];
  return data as DocumentSequenceConfig[];
}

export async function generateNextDocumentNumber(
  docType: DocumentSequenceType,
  companyCode = '',
  dateStr?: string
): Promise<string> {
  const safeDate = (dateStr || new Date().toISOString().slice(0, 10)).slice(0, 10);
  try {
    const { data, error } = await supabase.rpc('next_document_number', {
      p_doc_type: docType,
      p_company_code: (companyCode || '').trim().toUpperCase(),
      p_date: safeDate,
    });
    if (error || !data) {
      throw error || new Error('Empty sequence returned');
    }
    return String(data);
  } catch (err) {
    console.warn('next_document_number RPC fallback:', err);
    const prefixMap: Record<DocumentSequenceType, string> = {
      expense_slip: 'EXP',
      payment_slip: 'PAY',
      salary_slip: 'SAL',
      ca_report: 'CAR',
    };
    const yKey = computeYearKey(safeDate, 'fin_year');
    const rand = String(Math.floor(1000 + Math.random() * 8999));
    return [prefixMap[docType], companyCode.toUpperCase() || 'CO1', yKey, rand].join('/');
  }
}
