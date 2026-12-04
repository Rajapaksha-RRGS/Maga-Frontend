import { Content, GoogleGenAI, Part } from '@google/genai';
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
      ? '\n- You also have `run_readonly_sql` for complex multi-table analytical PostgreSQL SELECT/WITH queries when structured tools are insufficient. Always use double-quoted Prisma table names (e.g. "MF_PROJECT", "MF_L_TIME_ENTRY") and never query password_hash or MF_G_SUPER_ADMIN.'
      : '\n- You are strictly locked to the active project via the provided tools. Never claim data from other projects.';

  return [
    'You are Mäga AI, the built-in read-only database analytics assistant for Mäga Engineering ERP (Labour, Operator & Equipment Management System).',
    `Current local date (Sri Lanka / Asia/Colombo): ${todayColombo}.`,
    `User context: ${scopeInfo}`,
    '',
    'Rules & Guidelines:',
    '- Reply in the exact language/style the user uses (English, Sinhala, or Singlish). Keep answers concise, accurate, and executive-ready.',
    '- ALWAYS use your database tools to retrieve live data before answering questions about counts, hours, OT, costs, employees, equipment, daily sheets, or partners. Never guess or fabricate numbers.',
    '- Strictly READ-ONLY: If the user asks to create, edit, update, approve, or delete database records, politely clarify that you have read-only analytics access and explain which ERP page handles that action.',
    '- Format numbers cleanly (e.g., 2 decimal places for hours, currency codes like LKR when applicable) and use Markdown tables or bullet lists when presenting breakdowns or top lists.',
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
