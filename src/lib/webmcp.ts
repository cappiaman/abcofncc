// ==============================================================================
// WEBMCP TOOL REGISTRATION (navigator.modelContext & document.modelContext)
// Exposes structured read & helper tools to in-browser AI agents on page load.
// ==============================================================================

import {
  DEFAULT_COMPANIES,
  EXPENSE_CATEGORIES,
  PAYMENT_METHODS,
  PAID_FROM_SOURCES,
} from '../types';

interface WebMCPToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (input: Record<string, unknown>) => Promise<unknown> | unknown;
}

interface ModelContextAPI {
  registerTool?: (tool: WebMCPToolDefinition) => void;
}

let hasRegistered = false;

export function registerWebMCPTools(): void {
  if (hasRegistered || typeof window === 'undefined') {
    return;
  }

  const navModelContext = (navigator as Navigator & { modelContext?: ModelContextAPI })
    .modelContext;
  const docModelContext = (document as Document & { modelContext?: ModelContextAPI })
    .modelContext;

  const targets: ModelContextAPI[] = [];
  if (navModelContext && typeof navModelContext.registerTool === 'function') {
    targets.push(navModelContext);
  }
  if (
    docModelContext &&
    docModelContext !== navModelContext &&
    typeof docModelContext.registerTool === 'function'
  ) {
    targets.push(docModelContext);
  }

  if (targets.length === 0) {
    return;
  }

  hasRegistered = true;

  const tools: WebMCPToolDefinition[] = [
    {
      name: 'get_expensetracker_info',
      description:
        'Returns ExpenseTracker organization details, supported companies, contact info, and agent documentation links.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      execute: async () => ({
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              name: 'ExpenseTracker',
              domain: 'https://abcofncc.in',
              organizations: DEFAULT_COMPANIES.map((c) => ({
                name: c.name,
                code: c.code,
              })),
              contactEmail: 'admin@abcofncc.in',
              links: {
                about: 'https://abcofncc.in/about',
                contact: 'https://abcofncc.in/contact',
                terms: 'https://abcofncc.in/terms',
                privacy: 'https://abcofncc.in/privacy',
                llmsTxt: 'https://abcofncc.in/llms.txt',
                mcpServerCard: 'https://abcofncc.in/.well-known/mcp/server-card.json',
              },
            }),
          },
        ],
      }),
    },
    {
      name: 'get_expense_schema_options',
      description:
        'Lists supported expense categories, payment types, reimbursement sources, and multi-screenshot rules.',
      inputSchema: {
        type: 'object',
        properties: {},
      },
      execute: async () => ({
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              categories: EXPENSE_CATEGORIES,
              paymentTypes: PAYMENT_METHODS,
              paidFromSources: PAID_FROM_SOURCES,
              multiScreenshotRule:
                'When pairing an order/booking screenshot with a final UPI payment screenshot for the same order, the Payment App amount is prioritized and all screenshots are archived to Google Drive.',
            }),
          },
        ],
      }),
    },
    {
      name: 'calculate_order_expense_total',
      description:
        'Calculates total expense in INR from a base order fare and optional extra charges (tip, waiting, loading, toll).',
      inputSchema: {
        type: 'object',
        properties: {
          base_amount: {
            type: 'number',
            description: 'Base booking or bill amount in INR',
          },
          extra_charges: {
            type: 'number',
            description: 'Additional loading, waiting, tip, or toll amount in INR',
          },
        },
        required: ['base_amount'],
      },
      execute: async (input) => {
        const base = Number(input?.base_amount || 0);
        const extra = Number(input?.extra_charges || 0);
        const total = Math.round((base + extra) * 100) / 100;
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                currency: 'INR',
                base_amount: base,
                extra_charges: extra,
                total_amount: total,
              }),
            },
          ],
        };
      },
    },
  ];

  for (const target of targets) {
    for (const tool of tools) {
      try {
        target.registerTool?.(tool);
      } catch (err) {
        console.warn(`WebMCP tool registration note (${tool.name}):`, err);
      }
    }
  }
}
