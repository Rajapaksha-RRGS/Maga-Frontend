import api from '../../../config/api';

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

export interface AiDashboardResponse {
  report: AiDashboardReport;
  toolsUsed: string[];
  model: string;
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

  async generateDashboard(prompt: string): Promise<AiDashboardResponse> {
    const res = await api.post<AiDashboardResponse>('/ai/dashboard', {
      prompt,
    });
    return res.data;
  },
};
