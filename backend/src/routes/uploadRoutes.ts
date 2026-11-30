import { Router, Request, Response } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { requireAuth } from '../middleware/authMiddleware';

const router = Router();

// Ensure upload directory exists safely (works in both local and Vercel serverless /tmp)
const uploadDir = process.env.VERCEL
  ? path.join('/tmp', 'uploads', 'documents')
  : path.join(__dirname, '../../uploads/documents');

try {
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
} catch (err) {
  console.warn('Warning: Could not create upload directory:', err);
}

// Multer storage configuration
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      if (!fs.existsSync(uploadDir)) {
        fs.mkdirSync(uploadDir, { recursive: true });
      }
    } catch {
      // Ignore
    }
    cb(null, uploadDir);
  },
  filename: (_req, file, cb) => {
    const timestamp = Date.now();
    const sanitizedName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, '_');
    cb(null, `${timestamp}-${sanitizedName}`);
  },
});

// File filter: accept PDFs and document scan images
const fileFilter = (
  _req: Request,
  file: Express.Multer.File,
  cb: multer.FileFilterCallback
) => {
  const allowedMimes = [
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp',
  ];
  if (allowedMimes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only PDF and Image documents (JPG, PNG, WebP) are allowed.'));
  }
};

const upload = multer({
  storage,
  limits: {
    fileSize: 20 * 1024 * 1024, // 20 MB max file size
  },
  fileFilter,
});

// POST /api/uploads/document — Upload single combined dossier document
router.post(
  '/document',
  requireAuth,
  upload.single('document'),
  (req: Request, res: Response): void => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'No document file uploaded' });
        return;
      }

      // Return relative URL that is statically served
      const fileUrl = `/uploads/documents/${req.file.filename}`;
      res.json({
        success: true,
        fileUrl,
        filename: req.file.filename,
        originalName: req.file.originalname,
        size: req.file.size,
        mimetype: req.file.mimetype,
      });
    } catch (error: any) {
      console.error('File upload error:', error);
      res.status(500).json({ error: error.message || 'Failed to process document upload' });
    }
  }
);

export default router;
