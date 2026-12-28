import express, { Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
dotenv.config();

import employeeRoutes from './routes/employeeRoutes';
import businessPartnerRoutes from './routes/businessPartnerRoutes';
import activityCodeRoutes from './routes/activityCodeRoutes';
import timeEntryRoutes from './routes/timeEntryRoutes';
import authRoutes from './routes/authRoutes';
import supervisorRoutes from './routes/supervisorRoutes';
import assignmentRoutes from './routes/assignmentRoutes';
import reportRoutes from './routes/reportRoutes';
import timeCardRoutes from './routes/timeCardRoutes';
import equipmentRoutes from './routes/equipmentRoutes';
import path from 'path';
import calendarRoutes from './routes/calendarRoutes';
import tenantRoutes from './routes/tenantRoutes';
import corporateRoutes from './routes/corporateRoutes';
import uploadRoutes from './routes/uploadRoutes';
import practiceRouter from './routes/practiceRouter';
import aiRoutes from './routes/aiRoutes';
import notificationRoutes from './routes/notificationRoutes';
const app = express();
const PORT = process.env.PORT || 5000;

app.disable('x-powered-by');

// Security headers middleware
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '0');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  next();
});

// Simple in-memory rate limiter for auth endpoints (30 requests per 5 mins per IP)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
app.use('/api/auth/login', (req, res, next) => {
  if (req.method !== 'POST') return next();
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 5 * 60 * 1000 });
    return next();
  }
  entry.count += 1;
  if (entry.count > 30) {
    return res.status(429).json({ error: 'Too many login attempts. Please try again later.' });
  }
  next();
});

// 1. Crash-proof CORS Middleware
app.use(cors({
  origin: true, // Automatically reflects request origin (Vercel, localhost, etc.)
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Accept', 'X-Tenant-Id', 'x-tenant-id'],
}));

// 2. Preflight (OPTIONS) requests handler (Express 5 safe - avoids app.options('*') crash)
app.use((req, res, next) => {
  if (req.method === 'OPTIONS') {
    res.header('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS, PATCH');
    res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Accept, X-Tenant-Id, x-tenant-id');
    res.header('Access-Control-Allow-Credentials', 'true');
    return res.status(200).end();
  }
  next();
});

// Allow larger JSON payloads for master data CSV batches (e.g. 50+ wide rows with original + canonical keys)
app.use(express.json({ limit: '5mb' }));

import { resolveTenantMiddleware } from './middleware/tenantMiddleware';
app.use(resolveTenantMiddleware);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/corporate', corporateRoutes);
app.use('/api/supervisors', supervisorRoutes);
app.use('/api/assignments', assignmentRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/business-partners', businessPartnerRoutes);
app.use('/api/activity-codes', activityCodeRoutes);
app.use('/api/time-entries', timeEntryRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/time-cards', timeCardRoutes);
app.use('/api/equipment', equipmentRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/tenants', tenantRoutes);
app.use('/api/uploads', uploadRoutes);
app.use('/api/practice',practiceRouter);
app.use('/api/ai', aiRoutes);
app.use('/api/notifications', notificationRoutes);

// Static uploads serving for uploaded document scans and dossiers
app.use('/uploads', express.static(path.join(__dirname, '../uploads')));

app.get('/', (req, res) => {
  res.json({ status: "success", message: "Maga Backend API is running perfectly!" });
});

// Health check endpoint
app.get('/api/health', (req: Request, res: Response) => {
  res.json({
    status: 'ok',
    message: 'Mäga Engineering Backend API is running successfully!',
    timestamp: new Date().toISOString(),
  });
});

// 404 Handler
app.use((req: Request, res: Response) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`🚀 Mäga Backend server running on http://localhost:${PORT}`);
    console.log(`📋 Health Check: http://localhost:${PORT}/api/health`);
    console.log(`👥 Employees API: http://localhost:${PORT}/api/employees`);
  });
}

export default app;