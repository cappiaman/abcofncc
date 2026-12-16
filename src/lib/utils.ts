// ==============================================================================
// UTILITY FUNCTIONS: Formatting, Date helpers, Currency
// ==============================================================================

import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import type { Project } from '../types';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** Return deduplicated project IDs for an expense, supporting both project_ids[] and legacy project_id. */
export function getExpenseProjectIds(expense: {
  project_id?: string | null;
  project_ids?: string[] | null;
}): string[] {
  const ids = new Set<string>();
  if (Array.isArray(expense.project_ids)) {
    expense.project_ids.forEach((id) => {
      if (typeof id === 'string' && id.trim()) ids.add(id.trim());
    });
  }
  if (typeof expense.project_id === 'string' && expense.project_id.trim()) {
    ids.add(expense.project_id.trim());
  }
  return Array.from(ids);
}

/** Resolve Project objects linked to an expense against the loaded projects list. */
export function getExpenseProjects(
  expense: {
    project_id?: string | null;
    project_ids?: string[] | null;
    project?: Pick<Project, 'name' | 'code'> | Project | null;
  },
  allProjects: Project[]
): Array<Pick<Project, 'id' | 'name' | 'code'>> {
  const ids = getExpenseProjectIds(expense);
  if (ids.length === 0) return [];

  const projectMap = new Map(allProjects.map((p) => [p.id, p]));
  const resolved: Array<Pick<Project, 'id' | 'name' | 'code'>> = [];

  for (const id of ids) {
    const match = projectMap.get(id);
    if (match) {
      resolved.push({ id: match.id, name: match.name, code: match.code });
    } else if (id === expense.project_id && expense.project) {
      resolved.push({
        id,
        name: expense.project.name,
        code: expense.project.code,
      });
    }
  }
  return resolved;
}

// Format currency as Indian Rupees (INR ₹)
export function formatINR(amount: number | string | null | undefined): string {
  if (amount === null || amount === undefined || isNaN(Number(amount))) return '₹0.00';
  const num = Number(amount);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  }).format(num);
}

// Format date to readable string (e.g., 27 Nov 2026)
export function formatDate(dateString: string | null | undefined): string {
  if (!dateString) return '-';
  try {
    const parts = dateString.split('-');
    if (parts.length === 3) {
      const year = parseInt(parts[0], 10);
      const month = parseInt(parts[1], 10) - 1;
      const day = parseInt(parts[2], 10);
      const d = new Date(year, month, day);
      return d.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
    }
    return new Date(dateString).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return dateString;
  }
}

// Format time string to 12-hour AM/PM (e.g. 02:30 PM)
export function formatTime12(timeString: string | null | undefined): string {
  if (!timeString) return '';
  try {
    const [hoursStr, minutesStr] = timeString.split(':');
    let hours = parseInt(hoursStr, 10);
    const minutes = minutesStr || '00';
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12;
    hours = hours ? hours : 12; // 0 becomes 12
    const strHours = hours < 10 ? `0${hours}` : `${hours}`;
    return `${strHours}:${minutes} ${ampm}`;
  } catch {
    return timeString;
  }
}

// Get today's date in YYYY-MM-DD
export function getTodayDateStr(): string {
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Get current time in HH:MM
export function getCurrentTimeStr(): string {
  const d = new Date();
  const hours = String(d.getHours()).padStart(2, '0');
  const minutes = String(d.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

// Generate fallback client-side receipt code if DB function call fails
export function generateFallbackReceiptCode(companyCode: string, dateStr: string): string {
  const cleanDate = dateStr.replace(/-/g, '');
  const randomSuffix = Math.floor(100 + Math.random() * 900);
  return `${companyCode.toUpperCase()}-${cleanDate}-${randomSuffix}`;
}
