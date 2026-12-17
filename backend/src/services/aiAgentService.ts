import { Content, GoogleGenAI, Part, Schema, Type } from '@google/genai';
import { AiAgentContext, executeAiTool, getToolsForRole } from './aiToolsService';

export interface ChatHistoryMessage {
  role: 'user' | 'model';
  text: string;
}

export interface AiChatResult {
  reply: string;
  toolsUsed: string[];
  model: string;
}

export interface AiDashboardKpi {
  label: string;
  value: string;
  subtitle?: string;
  tone: 'emerald' | 'blue' | 'amber' | 'violet' | 'slate';
}

export interface AiDashboardChart {
  type: 'bar' | 'line' | 'area' | 'pie';
  title: string;
  subtitle?: string;
  xLabel?: string;
  yLabel?: string;
  series: Array<{ name: string; unit?: string }>;
  points: Array<{ label: string; values: number[] }>;
}

export interface AiDashboardTable {
  title: string;
  subtitle?: string;
  columns: string[];
  rows: string[][];
}

export interface AiDashboardInsight {
  type: 'positive' | 'warning' | 'info';
  text: string;
}

export interface AiDashboardReport {
  title: string;
  subtitle: string;
  executiveSummary: string;
  kpis: AiDashboardKpi[];
  charts: AiDashboardChart[];
  tables: AiDashboardTable[];
  insights: AiDashboardInsight[];
  followUpPrompts: string[];
}

export interface AiDashboardProgressStep {
  id: string;
  label: string;
  detail?: string;
  status: 'active' | 'done' | 'error';
}

export interface AiTokenUsage {
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
}

export interface AiDashboardResult {
  mode: 'chat' | 'report';
  chatReply?: string;
  report?: AiDashboardReport;
  toolsUsed: string[];
  model: string;
  steps?: AiDashboardProgressStep[];
  tokenUsage?: AiTokenUsage;
}

const MAX_DASHBOARD_HISTORY_ITEMS = 6;
const MAX_DASHBOARD_HISTORY_CHARS = 800;

function addTokenUsage(
  acc: AiTokenUsage,
  meta?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  }
) {
  if (!meta) return;
  acc.promptTokens += meta.promptTokenCount ?? 0;
  acc.outputTokens += meta.candidatesTokenCount ?? 0;
  acc.totalTokens += meta.totalTokenCount ?? 0;
}

const TOOL_ACTION_LABELS: Record<string, string> = {
  get_project_overview: 'Reading project overview',
  query_employees: 'Fetching employee records',
  query_equipment: 'Fetching equipment fleet',
  query_time_entries_and_hours: 'Querying labor & OT hours',
  query_daily_sheets_and_approvals: 'Checking daily sheets & approvals',
  query_equipment_logs: 'Querying equipment daily logs',
  query_activity_work_summary: 'Analyzing activity work summary',
  query_business_partners_and_rates: 'Checking partners & rates',
  query_transfers: 'Checking employee & equipment transfers',
  query_calendar_days: 'Reading project calendar',
  query_supervisor_activity_summary: 'Analyzing supervisor activities',
  run_readonly_sql: 'Running read-only SQL analytics',
};

function formatToolDetail(args: Record<string, unknown>): string | undefined {
  const parts: string[] = [];
  if (typeof args.startDate === 'string' && typeof args.endDate === 'string') {
    parts.push(`${args.startDate} to ${args.endDate}`);
  } else if (typeof args.date === 'string') {
    parts.push(args.date);
  } else if (typeof args.month === 'string') {
    parts.push(args.month);
  }
  if (typeof args.status === 'string' && args.status) {
    parts.push(args.status);
  }
  if (typeof args.trade === 'string' && args.trade) {
    parts.push(args.trade);
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

const DEFAULT_MODEL = 'gemini-2.5-flash';
const MAX_TOOL_ROUNDS = 6;
const MAX_HISTORY_ITEMS = 16;

export function getGeminiConfigStatus(): { configured: boolean; model: string } {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
  return {
    configured: Boolean(apiKey),
    model,
  };
}

// promet eka build kramu deta thawa one dewal ewa ekathu karagamu thawa hadagamu api 
function buildSystemInstruction(context: AiAgentContext): string {
  const todayColombo = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Colombo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  const scopeInfo =
    context.role === 'super_admin' && !context.projectId
      ? 'Global Head Office scope (Super Admin across all projects).'
      : `Project-scoped access for ${context.projectName || context.projectId || 'current project'} (Role: ${context.role}).`;

  const sqlNote =
    context.role === 'super_admin'
      ? '\n- You also have `run_readonly_sql` for complex multi-table analytical PostgreSQL SELECT/WITH queries when structured tools are insufficient. Always use double-quoted Prisma table names (e.g. "MF_PROJECT", "MF_L_TIME_ENTRY", "MF_L_LABOR_ACTIVITY_SPLIT", "MF_L_ACTIVITY_CODE", "MF_L_DAILY_SHEET", "MF_L_EQUIPMENT_DAILY_LOG", "MF_L_TRADE_RATE", "MF_L_INTERNAL_TRADE_RATE", "MF_L_CALENDAR", "MF_L_OPERATOR_EQUIPMENT_SPLIT") and never query password_hash or MF_G_SUPER_ADMIN.'
      : '\n- You are strictly locked to the active project via the provided tools. Never claim data from other projects.';

  return [
    'You are Mäga AI, the built-in read-only database analytics & QS reporting assistant for Mäga Engineering ERP (Labour, Operator & Equipment Management System).',
    `Current local date (Sri Lanka / Asia/Colombo): ${todayColombo}.`,
    `User context: ${scopeInfo}`,
    '',
    'Rules & Guidelines:',
    '- Reply in the exact language/style the user uses (English, Sinhala, or Singlish). Keep answers concise, accurate, and executive-ready.',
    '- ALWAYS use your database tools to retrieve live data before answering questions about counts, hours, OT, costs, employees, equipment, daily sheets, or partners. Never guess or fabricate numbers.',
    '- QS ACCURACY RULES:',
    '  * `totalWorkedHours` (stored in `shiftHours`) is TOTAL net hours worked (already includes `regularHours` + `overtimeHours` + `additionalHours` after meal breaks). NEVER add `totalWorkedHours` + `overtimeHours` together (that double-counts OT!). Always use `regularHours` + `overtimeHours` = `totalWorkedHours`.',
    '  * By default, labor/equipment/activity/supervisor tools filter to `approved` + `submitted` records (matching official ERP reports, excluding `draft` and `rejected`) unless the user explicitly asks for drafts, rejected, or all statuses.',
    '  * Never mix equipment utilization totals across different units (`Hrs`, `Days`, `km`, `mth`)—present per-unit breakdowns (`totalsByUnit`).',
    '  * If a tool reports `truncated: true`, explicitly note in the subtitle or insights that only the top subset is shown.',
    '- Strictly READ-ONLY: If the user asks to create, edit, update, approve, or delete database records, politely clarify that you have read-only analytics access and explain which ERP page handles that action.',
    '- Format numbers cleanly (2 decimal places for hours/costs, currency codes like LKR when applicable).',
    '- If a query returns no records or needs a narrower filter (like a date range or project code), clearly say so and suggest a follow-up.',
    sqlNote,
  ].join('\n');
}

export async function runAiChat(
  message: string,
  history: ChatHistoryMessage[],
  context: AiAgentContext
): Promise<AiChatResult> {
  const { configured, model } = getGeminiConfigStatus();
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (!configured || !apiKey) {
    const err = new Error('GEMINI_API_KEY is not configured in backend environment variables.');
    (err as Error & { statusCode?: number }).statusCode = 503;
    throw err;
  }

  const ai = new GoogleGenAI({ apiKey });
  const tools = getToolsForRole(context.role);

  const sanitizedHistory: Content[] = history
    .filter((h) => h && (h.role === 'user' || h.role === 'model') && typeof h.text === 'string' && h.text.trim())
    .slice(-MAX_HISTORY_ITEMS)
    .map((h) => ({
      role: h.role,
      parts: [{ text: h.text.slice(0, 4000) }],
    }));

  const contents: Content[] = [
    ...sanitizedHistory,
    {
      role: 'user',
      parts: [{ text: message.trim() }],
    },
  ];

  const toolsUsed = new Set<string>();
  const systemInstruction = buildSystemInstruction(context);

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction,
        temperature: 0.2,
        tools: [{ functionDeclarations: tools }],
      },
    });

    const functionCalls = response.functionCalls;
    if (!functionCalls || functionCalls.length === 0) {
      const text = response.text?.trim();
      return {
        reply: text || 'No data summary was returned. Please try rephrasing your question.',
        toolsUsed: Array.from(toolsUsed),
        model,
      };
    }

    // Preserve the model's candidate content (including thought parts/signatures if any)
    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) {
      contents.push(modelContent);
    } else {
      contents.push({
        role: 'model',
        parts: functionCalls.map((fc) => ({ functionCall: fc })),
      });
    }

    // Execute all requested read-only tools in parallel
    const functionResponseParts: Part[] = await Promise.all(
      functionCalls.map(async (fc) => {
        const toolName = fc.name || 'unknown_tool';
        toolsUsed.add(toolName);
        try {
          const output = await executeAiTool(
            toolName,
            (fc.args as Record<string, unknown>) || {},
            context
          );
          return {
            functionResponse: {
              id: fc.id,
              name: toolName,
              response: { output },
            },
          };
        } catch (toolError) {
          const msg = toolError instanceof Error ? toolError.message : 'Tool execution failed';
          return {
            functionResponse: {
              id: fc.id,
              name: toolName,
              response: { error: msg },
            },
          };
        }
      })
    );

    contents.push({
      role: 'user',
      parts: functionResponseParts,
    });
  }

  return {
    reply:
      'I reached the maximum number of database lookup steps for this question. Could you narrow down the date range or specify a project/employee?',
    toolsUsed: Array.from(toolsUsed),
    model,
  };
}

const DASHBOARD_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING, description: 'Concise executive report title.' },
    subtitle: { type: Type.STRING, description: 'Scope, date range, or context subtitle.' },
    executiveSummary: {
      type: Type.STRING,
      description:
        'Clear 2-4 sentence AI interpretation of the retrieved data in the same language as the prompt (English, Sinhala, or Singlish).',
    },
    kpis: {
      type: Type.ARRAY,
      description: '2 to 4 headline KPI cards summarizing the core totals.',
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          value: { type: Type.STRING },
          subtitle: { type: Type.STRING },
          tone: { type: Type.STRING, enum: ['emerald', 'blue', 'amber', 'violet', 'slate'] },
        },
        required: ['label', 'value', 'tone'],
      },
    },
    charts: {
      type: Type.ARRAY,
      description: '1 to 3 visual charts built strictly from retrieved numbers. Empty array if no numeric chart fits.',
      items: {
        type: Type.OBJECT,
        properties: {
          type: { type: Type.STRING, enum: ['bar', 'line', 'area', 'pie'] },
          title: { type: Type.STRING },
          subtitle: { type: Type.STRING },
          xLabel: { type: Type.STRING },
          yLabel: { type: Type.STRING },
          series: {
            type: Type.ARRAY,
            description: 'Metric series definitions (1 series for pie, 1-3 series for bar/line/area).',
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                unit: { type: Type.STRING },
              },
              required: ['name'],
            },
          },
          points: {
            type: Type.ARRAY,
            description: 'Ordered chart data points; values array length must match series length.',
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                values: { type: Type.ARRAY, items: { type: Type.NUMBER } },
              },
              required: ['label', 'values'],
            },
          },
        },
        required: ['type', 'title', 'series', 'points'],
      },
    },
    tables: {
      type: Type.ARRAY,
      description: '1 to 2 detailed breakdown tables with formatted cell strings.',
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          subtitle: { type: Type.STRING },
          columns: { type: Type.ARRAY, items: { type: Type.STRING } },
          rows: {
            type: Type.ARRAY,
            items: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
        },
        required: ['title', 'columns', 'rows'],
      },
    },
    insights: {
      type: Type.ARRAY,
      description: '2 to 4 key analytical findings, outliers, or operational observations.',
      items: {
        type: Type.OBJECT,
        properties: {
          type: { type: Type.STRING, enum: ['positive', 'warning', 'info'] },
          text: { type: Type.STRING },
        },
        required: ['type', 'text'],
      },
    },
    followUpPrompts: {
      type: Type.ARRAY,
      description: '2 to 3 suggested next prompts the user can click to drill deeper.',
      items: { type: Type.STRING },
    },
  },
  required: ['title', 'subtitle', 'executiveSummary', 'kpis', 'charts', 'tables', 'insights', 'followUpPrompts'],
};

function normalizeDashboardReport(raw: unknown, fallbackPrompt: string): AiDashboardReport {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<AiDashboardReport>;

  const validTones = new Set(['emerald', 'blue', 'amber', 'violet', 'slate']);
  const validChartTypes = new Set(['bar', 'line', 'area', 'pie']);
  const validInsightTypes = new Set(['positive', 'warning', 'info']);

  const kpis: AiDashboardKpi[] = Array.isArray(obj.kpis)
    ? obj.kpis.slice(0, 6).map((k) => ({
        label: String(k?.label || 'Metric'),
        value: String(k?.value ?? '0'),
        subtitle: k?.subtitle ? String(k.subtitle) : undefined,
        tone: validTones.has(String(k?.tone)) ? (k.tone as AiDashboardKpi['tone']) : 'slate',
      }))
    : [];

  const charts: AiDashboardChart[] = Array.isArray(obj.charts)
    ? obj.charts
        .slice(0, 4)
        .filter((c) => c && Array.isArray(c.series) && c.series.length > 0 && Array.isArray(c.points) && c.points.length > 0)
        .map((c) => {
          const series = c.series.slice(0, 4).map((s) => ({
            name: String(s?.name || 'Value'),
            unit: s?.unit ? String(s.unit) : undefined,
          }));
          const points = c.points.slice(0, 40).map((p) => ({
            label: String(p?.label || 'Item'),
            values: series.map((_, idx) => {
              const v = Number(p?.values?.[idx] ?? 0);
              return Number.isFinite(v) ? Number(v.toFixed(2)) : 0;
            }),
          }));
          return {
            type: validChartTypes.has(String(c.type)) ? (c.type as AiDashboardChart['type']) : 'bar',
            title: String(c.title || 'Analytics Chart'),
            subtitle: c.subtitle ? String(c.subtitle) : undefined,
            xLabel: c.xLabel ? String(c.xLabel) : undefined,
            yLabel: c.yLabel ? String(c.yLabel) : undefined,
            series,
            points,
          };
        })
    : [];

  const tables: AiDashboardTable[] = Array.isArray(obj.tables)
    ? obj.tables
        .slice(0, 4)
        .filter((t) => t && Array.isArray(t.columns) && t.columns.length > 0)
        .map((t) => ({
          title: String(t.title || 'Detailed Breakdown'),
          subtitle: t.subtitle ? String(t.subtitle) : undefined,
          columns: t.columns.map((col) => String(col)),
          rows: Array.isArray(t.rows)
            ? t.rows.slice(0, 200).map((row) =>
                t.columns.map((_, idx) => String((Array.isArray(row) ? row[idx] : '') ?? ''))
              )
            : [],
        }))
    : [];

  const insights: AiDashboardInsight[] = Array.isArray(obj.insights)
    ? obj.insights.slice(0, 5).map((ins) => ({
        type: validInsightTypes.has(String(ins?.type))
          ? (ins.type as AiDashboardInsight['type'])
          : 'info',
        text: String(ins?.text || ''),
      }))
    : [];

  const followUpPrompts: string[] = Array.isArray(obj.followUpPrompts)
    ? obj.followUpPrompts.slice(0, 4).map((p) => String(p)).filter(Boolean)
    : [];

  return {
    title: String(obj.title || 'AI Analytics Report'),
    subtitle: String(obj.subtitle || fallbackPrompt.slice(0, 120)),
    executiveSummary: String(
      obj.executiveSummary || 'Report generated from live database records.'
    ),
    kpis,
    charts,
    tables,
    insights,
    followUpPrompts,
  };
}

export async function generateAiDashboardReport(
  prompt: string,
  context: AiAgentContext,
  onProgress?: (step: AiDashboardProgressStep) => void,
  history: ChatHistoryMessage[] = []
): Promise<AiDashboardResult> {
  const { configured, model } = getGeminiConfigStatus();
  const apiKey = process.env.GEMINI_API_KEY?.trim();

  if (!configured || !apiKey) {
    const err = new Error('GEMINI_API_KEY is not configured in backend environment variables.');
    (err as Error & { statusCode?: number }).statusCode = 503;
    throw err;
  }

  const ai = new GoogleGenAI({ apiKey });
  const tools = getToolsForRole(context.role);
  const baseSystem = buildSystemInstruction(context);
  const tokenUsage: AiTokenUsage = { promptTokens: 0, outputTokens: 0, totalTokens: 0 };
  const recordedSteps: AiDashboardProgressStep[] = [];
  const emitStep = (step: AiDashboardProgressStep) => {
    const idx = recordedSteps.findIndex((s) => s.id === step.id);
    if (idx >= 0) {
      recordedSteps[idx] = step;
    } else {
      recordedSteps.push(step);
    }
    onProgress?.(step);
  };

  const gatheringInstruction = [
    baseSystem,
    '',
    'DATA GATHERING PHASE (FOR FULL BI REPORT DASHBOARD):',
    '- Call all relevant read-only database tools needed to produce a complete, QS-accurate executive BI dashboard for the user request.',
    '- Once you have gathered all required database facts, reply ONLY with the exact marker `[[DATA_READY]]` (do not write a long essay here; the structured KPI, chart, and table dashboard will be generated in the next step).',
  ].join('\n');

  const sanitizedHistory: Content[] = history
    .filter(
      (h) =>
        h &&
        (h.role === 'user' || h.role === 'model') &&
        typeof h.text === 'string' &&
        h.text.trim()
    )
    .slice(-MAX_DASHBOARD_HISTORY_ITEMS)
    .map((h) => ({
      role: h.role,
      parts: [{ text: h.text.trim().slice(0, MAX_DASHBOARD_HISTORY_CHARS) }],
    }));

  const contents: Content[] = [
    ...sanitizedHistory,
    {
      role: 'user',
      parts: [{ text: prompt.trim() }],
    },
  ];

  const toolsUsed = new Set<string>();

  emitStep({
    id: 'plan',
    label: 'Understanding request',
    detail: context.projectName || (context.role === 'super_admin' ? 'All Projects' : undefined),
    status: 'active',
  });

  // Phase 1: Multi-turn database tool calling
  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const response = await ai.models.generateContent({
      model,
      contents,
      config: {
        systemInstruction: gatheringInstruction,
        temperature: 0.15,
        maxOutputTokens: 1024,
        tools: [{ functionDeclarations: tools }],
      },
    });

    addTokenUsage(tokenUsage, response.usageMetadata);

    if (round === 0) {
      emitStep({
        id: 'plan',
        label: 'Planned lookup',
        detail: context.projectName || (context.role === 'super_admin' ? 'All Projects' : undefined),
        status: 'done',
      });
    }

    const functionCalls = response.functionCalls;
    const modelContent = response.candidates?.[0]?.content;
    if (modelContent) {
      contents.push(modelContent);
    }

    if (!functionCalls || functionCalls.length === 0) {
      break;
    }

    if (!modelContent) {
      contents.push({
        role: 'model',
        parts: functionCalls.map((fc) => ({ functionCall: fc })),
      });
    }

    const functionResponseParts: Part[] = await Promise.all(
      functionCalls.map(async (fc, callIdx) => {
        const toolName = fc.name || 'unknown_tool';
        const args = (fc.args as Record<string, unknown>) || {};
        const stepId = `tool-${round}-${callIdx}-${toolName}`;
        const label = TOOL_ACTION_LABELS[toolName] || `Querying ${toolName}`;
        const detail = formatToolDetail(args);

        toolsUsed.add(toolName);
        emitStep({ id: stepId, label, detail, status: 'active' });

        try {
          const output = await executeAiTool(toolName, args, context);
          emitStep({ id: stepId, label, detail, status: 'done' });
          return {
            functionResponse: {
              id: fc.id,
              name: toolName,
              response: { output },
            },
          };
        } catch (toolError) {
          const msg = toolError instanceof Error ? toolError.message : 'Tool execution failed';
          emitStep({ id: stepId, label, detail: msg, status: 'error' });
          return {
            functionResponse: {
              id: fc.id,
              name: toolName,
              response: { error: msg },
            },
          };
        }
      })
    );

    contents.push({
      role: 'user',
      parts: functionResponseParts,
    });
  }

  // Phase 2: Always synthesize strict JSON BI Dashboard specification from verified tool outputs
  emitStep({
    id: 'synthesize',
    label: 'Analyzing results & building report',
    status: 'active',
  });

  const synthesisInstruction = [
    baseSystem,
    '',
    'DASHBOARD SYNTHESIS PHASE:',
    '- Transform the verified database tool results in this conversation into a structured BI dashboard JSON.',
    '- Use ONLY numbers and entities observed in the tool outputs. Never invent numbers.',
    '- Write title, executiveSummary, insights, and followUpPrompts in the same language as the user prompt (English, Sinhala, or Singlish).',
    '- Choose the best chart types (bar for comparisons, line/area for dates/trends, pie for share/distribution). Keep chart labels concise so they display cleanly.',
    '- Only include charts when numeric comparisons or trends genuinely benefit from visualization. For pure operational lists, exception audits, or non-chart breakdowns, use tables (and optional kpis) with charts: [].',
    '- Keep all descriptive text minimal and concise: executiveSummary 1-2 short sentences, short 1-line insights, and omit or keep KPI/chart/table subtitles to a few words.',
    '- Ensure every point.values array has the exact same length as chart.series.',
    '- If no records match the prompt, return empty charts/tables and clearly explain why in executiveSummary.',
  ].join('\n');

  contents.push({
    role: 'user',
    parts: [
      {
        text: 'Now generate the complete structured JSON report dashboard based strictly on the retrieved database data above.',
      },
    ],
  });

  const synthesisResponse = await ai.models.generateContent({
    model,
    contents,
    config: {
      systemInstruction: synthesisInstruction,
      temperature: 0.15,
      maxOutputTokens: 8192,
      responseMimeType: 'application/json',
      responseSchema: DASHBOARD_RESPONSE_SCHEMA,
    },
  });

  addTokenUsage(tokenUsage, synthesisResponse.usageMetadata);

  const jsonText = synthesisResponse.text?.trim() || '{}';
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    parsed = {
      title: 'AI Analytics Summary',
      subtitle: prompt.trim(),
      executiveSummary: jsonText || 'Unable to parse structured report response.',
      kpis: [],
      charts: [],
      tables: [],
      insights: [],
      followUpPrompts: [],
    };
  }

  emitStep({
    id: 'synthesize',
    label: 'Generated report',
    status: 'done',
  });

  return {
    mode: 'report',
    report: normalizeDashboardReport(parsed, prompt.trim()),
    toolsUsed: Array.from(toolsUsed),
    model,
    steps: recordedSteps,
    tokenUsage,
  };
}
