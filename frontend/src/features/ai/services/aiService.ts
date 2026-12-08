import api, { API_URL, apiFetch } from '../../../config/api';

export interface AiChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  toolsUsed?: string[];
  model?: string;
  timestamp: string;
  isError?: boolean;
}

export interface AiStatusResponse {
  configured: boolean;
  model: string;
  role: string;
  scope: 'global' | 'project';
  projectName?: string;
}

export interface AiChatResponse {
  reply: string;
  toolsUsed: string[];
  model: string;
  scope: 'global' | 'project';
  projectName?: string;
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

export interface AiDashboardResponse {
  mode: 'chat' | 'report';
  chatReply?: string;
  report?: AiDashboardReport;
  toolsUsed: string[];
  model: string;
  steps?: AiDashboardProgressStep[];
  tokenUsage?: AiTokenUsage;
  scope: 'global' | 'project';
  projectName?: string;
  generatedAt: string;
}

export const aiService = {
  async getStatus(): Promise<AiStatusResponse> {
    const res = await api.get<AiStatusResponse>('/ai/status');
    return res.data;
  },

  async sendMessage(
    message: string,
    history: Array<{ role: 'user' | 'model'; text: string }>
  ): Promise<AiChatResponse> {
    const res = await api.post<AiChatResponse>('/ai/chat', {
      message,
      history,
    });
    return res.data;
  },

  async generateDashboard(
    prompt: string,
    history?: Array<{ role: 'user' | 'model'; text: string }>
  ): Promise<AiDashboardResponse> {
    const res = await api.post<AiDashboardResponse>('/ai/dashboard', {
      prompt,
      history,
    });
    return res.data;
  },

  async generateDashboardStream(
    prompt: string,
    onStep: (step: AiDashboardProgressStep) => void,
    signal?: AbortSignal,
    history?: Array<{ role: 'user' | 'model'; text: string }>
  ): Promise<AiDashboardResponse> {
    const res = await apiFetch(`${API_URL}/ai/dashboard/stream`, {
      method: 'POST',
      body: JSON.stringify({ prompt, history }),
      signal,
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      throw new Error(
        errData?.message || errData?.error || `Request failed with status ${res.status}`
      );
    }

    if (!res.body) {
      return this.generateDashboard(prompt, history);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalResult: AiDashboardResponse | null = null;

    const processLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      const evt = JSON.parse(trimmed) as
        | { type: 'step'; step: AiDashboardProgressStep }
        | { type: 'result'; data: AiDashboardResponse }
        | { type: 'error'; error: string };

      if (evt.type === 'step') {
        onStep(evt.step);
      } else if (evt.type === 'result') {
        finalResult = evt.data;
      } else if (evt.type === 'error') {
        throw new Error(evt.error || 'Failed to generate AI report.');
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
      }
    }

    if (buffer.trim()) {
      processLine(buffer);
    }

    if (!finalResult) {
      throw new Error('Report stream ended without a final result.');
    }
    return finalResult;
  },
};
