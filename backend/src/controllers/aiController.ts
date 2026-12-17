import { Request, Response } from 'express';
import prisma from '../config/prisma';
import {
  AiDashboardProgressStep,
  ChatHistoryMessage,
  generateAiDashboardReport,
  getGeminiConfigStatus,
  runAiChat,
} from '../services/aiAgentService';
import { AiAgentContext } from '../services/aiToolsService';

const aiRateLimiter = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX = 30;

function checkUserRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = aiRateLimiter.get(userId);
  if (!entry || now > entry.resetAt) {
    aiRateLimiter.set(userId, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    return true;
  }
  entry.count += 1;
  return entry.count <= RATE_LIMIT_MAX;
}

async function buildAiContext(req: Request): Promise<AiAgentContext | null> {
  const user = req.user;
  if (!user) return null;

  let projectId: string | undefined;
  if (user.role === 'super_admin') {
    if (req.resolvedProjectId && req.resolvedProjectId !== 'GLOBAL') {
      projectId = req.resolvedProjectId;
    }
  } else {
    const scopedId = req.resolvedProjectId || user.tenantId;
    if (!scopedId || scopedId === 'GLOBAL') {
      return null;
    }
    projectId = scopedId;
  }

  let projectName: string | undefined;
  if (projectId) {
    const project = await prisma.mF_P_Project.findUnique({
      where: { id: projectId },
      select: { projectCode: true, projectName: true },
    });
    if (project) {
      projectName =  project.projectName;
    }
  }

  return {
    userId: user.userId,
    role: user.role,
    projectId,
    projectName,
  };
}

export const getAiStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const context = await buildAiContext(req);
    if (!context) {
      res.status(403).json({ error: 'Valid project or super admin context is required.' });
      return;
    }

    const { configured, model } = getGeminiConfigStatus();
    res.json({
      configured,
      model,
      role: context.role,
      scope: context.projectId ? 'project' : 'global',
      projectName: context.projectName || (context.role === 'super_admin' ? 'All Projects (Head Office)' : undefined),
    });
  } catch (error) {
    console.error('Error in getAiStatus:', error);
    res.status(500).json({ error: 'Failed to check AI assistant status' });
  }
};

export const chatWithAiAgent = async (req: Request, res: Response): Promise<void> => {
  try {
    const context = await buildAiContext(req);
    if (!context) {
      res.status(403).json({ error: 'Valid project or super admin context is required.' });
      return;
    }

    if (!checkUserRateLimit(context.userId)) {
      res.status(429).json({
        error: 'Rate limit reached (30 messages per 5 minutes). Please wait a moment and try again.',
      });
      return;
    }

    const { message, history } = req.body || {};
    if (!message || typeof message !== 'string' || !message.trim()) {
      res.status(400).json({ error: 'Message is required.' });
      return;
    }

    if (message.trim().length > 2000) {
      res.status(400).json({ error: 'Message is too long (maximum 2000 characters).' });
      return;
    }

    const safeHistory: ChatHistoryMessage[] = Array.isArray(history)
      ? history
          .filter(
            (item): item is ChatHistoryMessage =>
              Boolean(item) &&
              (item.role === 'user' || item.role === 'model') &&
              typeof item.text === 'string'
          )
          .slice(-16)
      : [];

    const result = await runAiChat(message, safeHistory, context);
    res.json({
      reply: result.reply,
      toolsUsed: result.toolsUsed,
      model: result.model,
      scope: context.projectId ? 'project' : 'global',
      projectName: context.projectName || 'Head Office (All Projects)',
    });
  } catch (error) {
    const statusCode = (error as Error & { statusCode?: number })?.statusCode;
    if (statusCode === 503) {
      res.status(503).json({
        error:
          'Gemini API key is not configured yet. Please add GEMINI_API_KEY to backend/.env and restart the backend server.',
      });
      return;
    }

    console.error('Error in chatWithAiAgent:', error);
    const errMsg = error instanceof Error ? error.message : 'Failed to process AI query';
    res.status(500).json({ error: errMsg });
  }
};

export const generateAiDashboard = async (req: Request, res: Response): Promise<void> => {
  try {
    const context = await buildAiContext(req);
    if (!context) {
      res.status(403).json({ error: 'Valid project or super admin context is required.' });
      return;
    }

    if (!checkUserRateLimit(context.userId)) {
      res.status(429).json({
        error: 'Rate limit reached (30 requests per 5 minutes). Please wait a moment and try again.',
      });
      return;
    }

    const { prompt, history } = req.body || {};
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Report prompt is required.' });
      return;
    }

    if (prompt.trim().length > 2000) {
      res.status(400).json({ error: 'Prompt is too long (maximum 2000 characters).' });
      return;
    }

    const safeHistory: ChatHistoryMessage[] = Array.isArray(history)
      ? history
          .filter(
            (item): item is ChatHistoryMessage =>
              Boolean(item) &&
              (item.role === 'user' || item.role === 'model') &&
              typeof item.text === 'string'
          )
          .slice(-6)
      : [];

    const result = await generateAiDashboardReport(prompt, context, undefined, safeHistory);
    res.json({
      mode: result.mode,
      chatReply: result.chatReply,
      report: result.report,
      toolsUsed: result.toolsUsed,
      model: result.model,
      steps: result.steps || [],
      tokenUsage: result.tokenUsage,
      scope: context.projectId ? 'project' : 'global',
      projectName: context.projectName || 'Head Office (All Projects)',
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    const statusCode = (error as Error & { statusCode?: number })?.statusCode;
    if (statusCode === 503) {
      res.status(503).json({
        error:
          'Gemini API key is not configured yet. Please add GEMINI_API_KEY to backend/.env and restart the backend server.',
      });
      return;
    }

    console.error('Error in generateAiDashboard:', error);
    const errMsg = error instanceof Error ? error.message : 'Failed to generate AI report dashboard';
    res.status(500).json({ error: errMsg });
  }
};

export const generateAiDashboardStream = async (req: Request, res: Response): Promise<void> => {
  let streamStarted = false;
  let clientClosed = false;

  // Listen on `res` rather than `req`: in Node 16+, `req` emits 'close' as soon as
  // express.json() finishes reading the POST body, which would mark the stream closed
  // before any NDJSON events are written.
  res.on('close', () => {
    if (!res.writableFinished) {
      clientClosed = true;
    }
  });

  const writeEvent = (payload: unknown) => {
    if (clientClosed || res.writableEnded) return;
    res.write(`${JSON.stringify(payload)}\n`);
  };

  try {
    const context = await buildAiContext(req);
    if (!context) {
      res.status(403).json({ error: 'Valid project or super admin context is required.' });
      return;
    }

    if (!checkUserRateLimit(context.userId)) {
      res.status(429).json({
        error: 'Rate limit reached (30 requests per 5 minutes). Please wait a moment and try again.',
      });
      return;
    }

    const { prompt, history } = req.body || {};
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      res.status(400).json({ error: 'Report prompt is required.' });
      return;
    }

    if (prompt.trim().length > 2000) {
      res.status(400).json({ error: 'Prompt is too long (maximum 2000 characters).' });
      return;
    }

    const safeHistory: ChatHistoryMessage[] = Array.isArray(history)
      ? history
          .filter(
            (item): item is ChatHistoryMessage =>
              Boolean(item) &&
              (item.role === 'user' || item.role === 'model') &&
              typeof item.text === 'string'
          )
          .slice(-6)
      : [];

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();
    streamStarted = true;

    const result = await generateAiDashboardReport(
      prompt,
      context,
      (step: AiDashboardProgressStep) => {
        writeEvent({ type: 'step', step });
      },
      safeHistory
    );

    writeEvent({
      type: 'result',
      data: {
        mode: result.mode,
        chatReply: result.chatReply,
        report: result.report,
        toolsUsed: result.toolsUsed,
        model: result.model,
        steps: result.steps || [],
        tokenUsage: result.tokenUsage,
        scope: context.projectId ? 'project' : 'global',
        projectName: context.projectName || 'Head Office (All Projects)',
        generatedAt: new Date().toISOString(),
      },
    });
    if (!res.writableEnded) res.end();
  } catch (error) {
    const statusCode = (error as Error & { statusCode?: number })?.statusCode;
    const errMsg =
      statusCode === 503
        ? 'Gemini API key is not configured yet. Please add GEMINI_API_KEY to backend/.env and restart the backend server.'
        : error instanceof Error
        ? error.message
        : 'Failed to generate AI report dashboard';

    if (!streamStarted) {
      res.status(statusCode === 503 ? 503 : 500).json({ error: errMsg });
      return;
    }

    writeEvent({ type: 'error', error: errMsg });
    if (!res.writableEnded) res.end();
  }
};
