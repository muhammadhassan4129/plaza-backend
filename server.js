import express from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import cron from 'node-cron';
import path from 'node:path';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

import connectDB from './config/db.js';

import shopRoutes from './routes/shopRoutes.js';
import tenantRoutes from './routes/tenantRoutes.js';
import agreementRoutes from './routes/agreementRoutes.js';
import invoiceRoutes from './routes/invoiceRoutes.js';
import expenseRoutes from './routes/expenseRoutes.js';
import dashboardRoutes from './routes/dashboardRoutes.js';
import reportRoutes from './routes/reportRoutes.js';
import exportRoutes from './routes/exportRoutes.js';
import authRoutes from './routes/authRoutes.js';
import cronRoutes from './routes/cronRoutes.js';

import {
  generateCurrentMonthInvoices,
} from './services/invoiceAutomationService.js';

dotenv.config();

const app = express();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ==========================================
// CORS - BEFORE DATABASE AND API ROUTES
// ==========================================

app.use(
  cors({
    origin: '*',
    methods: [
      'GET',
      'POST',
      'PUT',
      'PATCH',
      'DELETE',
      'OPTIONS',
    ],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
    ],
    optionsSuccessStatus: 204,
    maxAge: 86400,
  })
);

app.use(express.json());

// ==========================================
// STATIC FILES
// ==========================================

app.use(
  '/uploads',
  express.static(path.join(__dirname, 'uploads'))
);

// ==========================================
// HEALTH CHECK
// ==========================================

app.get('/', (req, res) => {
  res.status(200).send(
    'Plaza Management API is running...'
  );
});

app.get('/health', async (req, res) => {
  try {
    await connectDB();

    return res.status(200).json({
      success: true,
      server: 'running',
      database: 'connected',
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    return res.status(503).json({
      success: false,
      server: 'running',
      database: 'unavailable',
    });
  }
});

// ==========================================
// DATABASE CONNECTION MIDDLEWARE
// ==========================================

app.use('/api', async (req, res, next) => {
  try {
    await connectDB();
    next();
  } catch (error) {
    console.error(
      'Database middleware error:',
      error.message
    );

    return res.status(503).json({
      success: false,
      message:
        'Database temporarily unavailable. Please try again.',
    });
  }
});

// ==========================================
// API ROUTES
// ==========================================

app.use('/api/auth', authRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/shops', shopRoutes);
app.use('/api/tenants', tenantRoutes);
app.use('/api/agreements', agreementRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/exports', exportRoutes);
app.use('/api/cron', cronRoutes);

// ==========================================
// INVOICE AUTOMATION
// ==========================================

const runInvoiceJob = async () => {
  try {
    await connectDB();

    const result =
      await generateCurrentMonthInvoices();

    console.log('Invoice automation:', result);
  } catch (error) {
    console.error(
      'Invoice automation failed:',
      error.message
    );
  }
};

// ==========================================
// EXPORT CLEANUP
// ==========================================

const cleanupExports = async () => {
  const directory = path.join(
    tmpdir(),
    'plaza-exports'
  );

  try {
    const entries = await fs.readdir(directory, {
      withFileTypes: true,
    });

    for (const entry of entries) {
      if (
        !entry.isFile() ||
        !/\.(pdf|xlsx)$/i.test(entry.name)
      ) {
        continue;
      }

      const filePath = path.join(
        directory,
        entry.name
      );

      try {
        const stats = await fs.stat(filePath);

        if (
          Date.now() - stats.mtimeMs >
          24 * 60 * 60 * 1000
        ) {
          await fs.unlink(filePath);
        }
      } catch (error) {
        if (error.code !== 'ENOENT') {
          throw error;
        }
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') {
      console.error(
        'Export cleanup failed:',
        error.message
      );
    }
  }
};

// ==========================================
// 404 HANDLER
// ==========================================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found',
  });
});

// ==========================================
// GLOBAL ERROR HANDLER
// ==========================================

app.use((error, req, res, next) => {
  console.error(
    'Unhandled API error:',
    error.message
  );

  if (res.headersSent) {
    return next(error);
  }

  return res.status(500).json({
    success: false,
    message: 'Internal server error',
  });
});

// ==========================================
// LOCAL / SERVERLESS ENVIRONMENT
// ==========================================

const isServerless =
  process.env.VERCEL === '1' ||
  process.env.SERVERLESS === 'true';

if (!isServerless) {
  const PORT = process.env.PORT || 5000;

  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });

  connectDB().catch((error) => {
    console.error(
      'Initial database connection failed:',
      error.message
    );
  });

  if (process.env.ENABLE_INTERNAL_CRON !== 'false') {
    cron.schedule('5 0 * * *', runInvoiceJob, {
      timezone: 'Asia/Karachi',
      noOverlap: true,
    });

    cron.schedule('0 2 * * *', cleanupExports, {
      timezone: 'Asia/Karachi',
      noOverlap: true,
    });

    void runInvoiceJob();
  }
}

export default app;