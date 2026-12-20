// ==============================================================================
// APPLICATION TYPE DEFINITIONS
// ==============================================================================

export type UserRole = 'admin' | 'secondary_admin' | 'ca' | 'member';
export type UserStatus = 'pending' | 'approved' | 'rejected' | 'deactivated';

export type PermissionKey =
  | 'log_expense'
  | 'view_own_history'
  | 'view_all_expenses'
  | 'reimbursements_manage'
  | 'reimbursement_history_all'
  | 'ca_reports'
  | 'projects_view'
  | 'projects_edit'
  | 'summary_reports'
  | 'hr_manage'
  | 'my_account'
  | 'edit_doc_refs';

export type UserPermissions = Partial<Record<PermissionKey, boolean>>;

export interface AppSettings {
  id: string;
  signup_default_role: 'member' | 'ca' | 'secondary_admin';
  signup_default_permissions: UserPermissions;
  updated_by?: string | null;
  updated_at?: string;
}

export type DocumentSequenceType = 'expense_slip' | 'payment_slip' | 'salary_slip' | 'ca_report';

export interface DocumentSequenceConfig {
  id: DocumentSequenceType;
  label: string;
  prefix: string;
  year_mode: 'cal_year' | 'fin_year';
  include_company_code: boolean;
  separator: string;
  padding: number;
  last_year_key: string;
  last_number: number;
  year_counters?: Record<string, number>;
  updated_at?: string;
}

export interface SalarySlip {
  id: string;
  slip_number: string;
  company_id?: string | null;
  user_id?: string | null;
  employee_name: string;
  employee_code?: string;
  designation?: string;
  pay_period: string;
  pay_date: string;
  working_days?: number;
  basic_pay: number;
  allowances: number;
  deductions: number;
  net_pay: number;
  payment_method?: string;
  payment_reference?: string;
  notes?: string;
  created_by?: string | null;
  created_by_name?: string;
  created_at: string;
}

export interface Profile {
  id: string;
  full_name: string;
  email: string;
  phone?: string;
  avatar_url?: string;
  role: UserRole;
  status: UserStatus;
  employee_code?: string;
  designation?: string;
  department?: string;
  joining_date?: string | null;
  employment_type?: string;
  work_location?: string;
  reporting_manager?: string;
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  pan_number?: string;
  aadhaar_last4?: string;
  bank_account_last4?: string;
  bank_ifsc?: string;
  upi_id?: string;
  blood_group?: string;
  date_of_birth?: string | null;
  address?: string;
  hr_notes?: string;
  working_days_override?: number | null;
  permissions?: UserPermissions;
  created_at: string;
  updated_at: string;
}

export interface AttendanceLog {
  id: string;
  user_id: string;
  work_date: string;
  status: 'present' | 'half_day' | 'wfh' | 'leave';
  note?: string;
  created_at: string;
}

export interface Company {
  id: string;
  name: string;
  code: string; // e.g., 'CO1', 'CO2'
  google_sheet_id: string;
  sheet_tab_name: string;
  google_drive_folder_id: string;
  ca_email?: string;
  ca_name?: string;
  ca_phone?: string;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export const DEFAULT_COMPANIES: Company[] = [
  {
    id: '0e316086-dad1-47e0-af2c-d990315bdb14',
    name: 'Ulpala Solution Pvt Ltd',
    code: 'CO1',
    google_sheet_id: '1hqdEGXo2GcsJrB49z_DKivLayQUzqq3x8hOzw8tc9Fk',
    sheet_tab_name: 'Sheet1',
    google_drive_folder_id: '1EfGYqfIEpWJv_CUUa88aypUtgSucuvsJ',
    is_active: true,
  },
  {
    id: '1cd41612-1f8b-403d-8335-0e08cff291c6',
    name: 'Savana Force LLP',
    code: 'CO2',
    google_sheet_id: '1VfqrI_tfr-FYQa4TGOcSHAG1BstIxY1H61bu-3i-p4Q',
    sheet_tab_name: 'Sheet1',
    google_drive_folder_id: '17XHBcn8ojtZbKoi8Wi01QOkVEYCEJvjy',
    is_active: true,
  },
];

export type ProjectStatus = 'active' | 'completed' | 'on_hold' | 'planned';

export interface Project {
  id: string;
  name: string;
  code?: string;
  company_id?: string;
  client_name?: string;
  description?: string;
  project_value?: number; // Total approximate project cost/value in INR
  budget?: number;        // Expense budget in INR
  people_count?: number;  // Number of people involved
  people_involved?: string; // Names / roles of people utilized
  project_location?: string; // Place of project
  manufacturing_unit?: string; // Manufacturing unit utilized
  communication?: string;   // Communication details, POC, contacts
  status: ProjectStatus;
  start_date?: string;
  end_date?: string;
  created_at?: string;
  updated_at?: string;
  company?: Company;
}

export type CategoryType = string;

export interface ExpenseCategoryConfig {
  id: string;
  name: string;
  sub_categories: string[];
  sort_order: number;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export const EXPENSE_CATEGORIES: string[] = [
  'Metro',
  'Food & Tea',
  'Rickshaw / Auto / Cab',
  'Travel',
  'Petty Cash',
  'Office & Operations',
  'Supplies & Materials',
  'Client Entertainment',
  'Fuel / Vehicle',
  'Misc',
];

export const DEFAULT_EXPENSE_CATEGORIES: ExpenseCategoryConfig[] = [
  { id: 'cat-1', name: 'Metro', sub_categories: ['Ticket / QR', 'Smart Card Recharge'], sort_order: 1, is_active: true },
  { id: 'cat-2', name: 'Food & Tea', sub_categories: ['Chai & Snacks', 'Lunch / Meal', 'Dinner', 'Water / Beverages'], sort_order: 2, is_active: true },
  { id: 'cat-3', name: 'Rickshaw / Auto / Cab', sub_categories: ['Auto / E-Rickshaw', 'Uber / Ola / Rapido', 'Waiting Charge'], sort_order: 3, is_active: true },
  { id: 'cat-4', name: 'Travel', sub_categories: ['Porter / Logistics', 'Tip / Loading / Waiting', 'Bus / Train', 'Toll / Fastag'], sort_order: 4, is_active: true },
  { id: 'cat-5', name: 'Fuel / Vehicle', sub_categories: ['Petrol', 'Diesel', 'CNG', 'Parking Slip', 'Maintenance / Repair'], sort_order: 5, is_active: true },
  { id: 'cat-6', name: 'Office & Operations', sub_categories: ['Printing & Stationery', 'Courier / Dispatch', 'Cleaning', 'Internet / Utility'], sort_order: 6, is_active: true },
  { id: 'cat-7', name: 'Supplies & Materials', sub_categories: ['Hardware / Tools', 'Raw Materials', 'Packaging', 'Site Supplies'], sort_order: 7, is_active: true },
  { id: 'cat-8', name: 'Client Entertainment', sub_categories: ['Client Meal', 'Meeting Refreshments', 'Gifts'], sort_order: 8, is_active: true },
  { id: 'cat-9', name: 'Petty Cash', sub_categories: ['Office Petty', 'Staff Advance', 'Misc Cash'], sort_order: 9, is_active: true },
  { id: 'cat-10', name: 'Misc', sub_categories: ['General', 'Other Charge'], sort_order: 10, is_active: true },
];

export type PaymentMethod =
  | 'Paytm / UPI'
  | 'Bank Transfer'
  | 'Credit / Debit Card'
  | 'Cash'
  | 'Petty Cash';

export const PAYMENT_METHODS: PaymentMethod[] = [
  'Paytm / UPI',
  'Bank Transfer',
  'Credit / Debit Card',
  'Cash',
  'Petty Cash',
];

export type PaidFromSource =
  | 'Personal Account'
  | 'Personal Cash'
  | 'Company Petty Cash'
  | 'Company Account';

export const PAID_FROM_SOURCES: PaidFromSource[] = [
  'Personal Account',
  'Personal Cash',
  'Company Petty Cash',
  'Company Account',
];

export type SyncStatus = 'pending' | 'synced' | 'failed';

export interface ReceiptAttachment {
  path?: string;
  drive_file_id?: string;
  drive_file_url?: string;
  name?: string;
}

export type ExpenseReviewStatus = 'pending' | 'disapproved' | 'resubmitted' | 'approved';

export interface Expense {
  id: string;
  receipt_code: string;
  doc_number?: string;
  company_id: string;
  user_id: string;
  project_id?: string | null;
  project_ids?: string[];
  expense_date: string; // YYYY-MM-DD
  expense_time: string; // HH:MM:SS or HH:MM
  expense_timestamp: string;
  category: CategoryType;
  sub_category?: string;
  payment_type: PaymentMethod;
  paid_from: PaidFromSource;
  merchant_or_payee: string;
  description: string;
  payment_id: string;
  amount: number;
  receipt_image_path?: string;
  drive_file_id?: string;
  drive_file_url?: string;
  receipt_attachments?: ReceiptAttachment[];
  reimbursement_id?: string | null;
  reimbursement_status?: 'unpaid' | 'partial' | 'reimbursed';
  reimbursed_amount?: number;
  review_status?: ExpenseReviewStatus;
  review_note?: string;
  worker_reply?: string;
  reviewed_by?: string;
  reviewed_at?: string | null;
  sync_status: SyncStatus;
  sync_error?: string | null;
  created_at: string;
  updated_at: string;
  company?: Company;
  project?: Project;
  user?: Profile;
}

export interface DetectedImageAmount {
  image_index: number;
  role: 'payment_app' | 'order_bill' | 'extra_charge' | 'receipt';
  label: string;
  amount: number | null;
}

export interface AIParseResult {
  amount: number | null;
  expense_date: string | null;
  expense_time: string | null;
  payment_type: string;
  payment_id: string;
  merchant_or_payee: string;
  description: string;
  suggested_category: string;
  suggested_sub_category?: string;
  confidence_score: number;
  low_confidence_fields: string[];
  detected_amounts?: DetectedImageAmount[];
  amount_selection_reason?: string;
}

export interface ExpenseFormData {
  company_id: string;
  project_id?: string;
  project_ids?: string[];
  expense_date: string;
  expense_time: string;
  category: CategoryType;
  sub_category?: string;
  payment_type: PaymentMethod;
  paid_from: PaidFromSource;
  merchant_or_payee: string;
  description: string;
  payment_id: string;
  amount: string | number;
  receipt_image_path?: string;
}

export interface ExpenseFilter {
  company_id?: string;
  project_id?: string;
  project_ids?: string[];
  user_id?: string;
  startDate?: string;
  endDate?: string;
  category?: string;
  payment_type?: string;
  paid_from?: string;
  search?: string;
  sync_status?: string;
}

export type RecipientCategoryLabel =
  | 'Team Member'
  | 'Partner'
  | 'Worker / Labor'
  | 'Client'
  | 'Vendor';

export interface ReimbursementAllocation {
  expense_id: string;
  receipt_code: string;
  allocated_amount: number;
  previous_reimbursed: number;
  bill_amount: number;
  status: 'partial' | 'reimbursed';
}

export interface Reimbursement {
  id: string;
  voucher_code: string;
  doc_number?: string;
  company_id: string;
  recipient_user_id?: string | null;
  recipient_name: string;
  recipient_role_label: string;
  recipient_email?: string;
  recipient_phone?: string;
  approved_by_user_id: string;
  approved_by_name: string;
  total_amount: number;
  expense_count: number;
  expense_ids: string[];
  allocations?: ReimbursementAllocation[];
  payment_date: string;
  payment_method: string;
  paid_from: string;
  payment_reference: string;
  notes: string;
  payment_slip_path?: string;
  payment_slip_drive_id?: string;
  payment_slip_drive_url?: string;
  status: 'approved' | 'cancelled';
  revoked_by_user_id?: string | null;
  revoked_by_name?: string;
  revoked_at?: string | null;
  revoke_reason?: string;
  created_at: string;
  updated_at: string;
  company?: Company;
}

export interface AppNotification {
  id: string;
  recipient_user_id: string;
  title: string;
  message: string;
  type: string;
  related_reimbursement_id?: string | null;
  related_expense_id?: string | null;
  is_read: boolean;
  created_at: string;
}

export interface ExpenseMessage {
  id: string;
  expense_id: string;
  sender_user_id: string;
  sender_name: string;
  sender_role: string;
  message: string;
  attachments: ReceiptAttachment[];
  created_at: string;
}

export interface CommsIntegrationStatus {
  email_mode?: string;
  email_ready?: boolean;
  email_sender_display?: string;
  email_reply_to?: string;
  smtp_configured?: boolean;
  smtp_host?: string;
  smtp_port?: number;
  smtp_user?: string;
  smtp_from_name?: string;
  resend_configured?: boolean;
  resend_from_email?: string;
  outlook_has_app: boolean;
  outlook_tenant_id: string;
  outlook_client_id_masked?: string;
  outlook_connected: boolean;
  outlook_email: string;
  outlook_name: string;
  whatsapp_configured: boolean;
  whatsapp_phone_number_id_masked?: string;
  whatsapp_display_number: string;
  whatsapp_enabled: boolean;
}
