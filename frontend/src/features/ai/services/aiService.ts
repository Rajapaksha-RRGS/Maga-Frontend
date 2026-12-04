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
};
