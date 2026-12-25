import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
  projectId: string;
};

// Initialize Firebase Admin ONLY for stateless ID token verification (no IAM required).
const adminApp = getApps().length
  ? getApp()
  : initializeApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAuth(adminApp);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[a-z0-9._-]{3,40}$/;
const MASTER_ADMIN_EMAIL = 'neloypal94@gmail.com';

interface AuthedRequest extends Request {
  user?: DecodedIdToken;
}

function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '').replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

async function requireFirebaseAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication token required.' });
    return;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

function isMasterAdminToken(token: DecodedIdToken | undefined): boolean {
  return Boolean(
    token &&
      token.email_verified === true &&
      typeof token.email === 'string' &&
      token.email.toLowerCase() === MASTER_ADMIN_EMAIL,
  );
}

function requireMasterAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!isMasterAdminToken(req.user)) {
    res.status(403).json({ error: 'Master Admin access required.' });
    return;
  }
  next();
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(express.json({ limit: '2mb' }));

  // Minimal security headers compatible with AI Studio iframe preview
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Server-authoritative session role check (never trusts client-supplied role)
  app.get('/api/auth/session', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    const isMaster = isMasterAdminToken(req.user);
    res.json({
      uid: req.user?.uid ?? null,
      email: typeof req.user?.email === 'string' ? req.user.email.toLowerCase() : null,
      emailVerified: req.user?.email_verified === true,
      role: isMaster ? 'admin' : 'user',
    });
  });

  function validateSingleExpense(body: Record<string, unknown>) {
    const errors: string[] = [];
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) {
      errors.push('Amount must be between 0.01 and 100,000,000 BDT.');
    }

    const expenseDate = typeof body.expenseDate === 'string' ? body.expenseDate.trim() : '';
    if (!DATE_RE.test(expenseDate)) {
      errors.push('Expense date must use YYYY-MM-DD format.');
    }

    const category = typeof body.category === 'string' ? body.category.trim() : '';
    if (category.length < 1 || category.length > 60) {
      errors.push('Category is required (max 60 characters).');
    }

    const description = typeof body.description === 'string' ? body.description.trim() : '';
    if (description.length < 1 || description.length > 200) {
      errors.push('Description must be between 1 and 200 characters.');
    }

    const location = typeof body.location === 'string' ? body.location.trim() : '';
    if (location.length > 200) {
      errors.push('Location / route cannot exceed 200 characters.');
    }

    const notes = typeof body.notes === 'string' ? body.notes : '';
    if (notes.length > 1000) {
      errors.push('Notes cannot exceed 1000 characters.');
    }

    const rawLine = typeof body.rawLine === 'string' ? body.rawLine : '';
    if (rawLine.length > 500) {
      errors.push('Original pasted text cannot exceed 500 characters.');
    }

    return {
      errors,
      normalized: {
        amount: Math.round(amount * 100) / 100,
        currency: 'BDT',
        expenseDate,
        category,
        description,
        location,
        notes: notes.trim(),
        rawLine,
      },
    };
  }

  // Server-side validation check for single expense entries (verifies Firebase ID token)
  app.post('/api/expenses/validate', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    // Block privilege escalation / cross-user spoofing via direct API requests
    if ('role' in body && body.role !== undefined && body.role !== 'user') {
      res.status(403).json({ valid: false, error: 'Role assignment is not allowed.' });
      return;
    }
    if (
      typeof body.ownerId === 'string' &&
      body.ownerId.trim() !== '' &&
      body.ownerId.trim() !== req.user?.uid &&
      !isMasterAdminToken(req.user)
    ) {
      res.status(403).json({ valid: false, error: 'Cannot submit expenses for another user.' });
      return;
    }
    const { errors, normalized } = validateSingleExpense(body);
    if (errors.length > 0) {
      res.status(400).json({ valid: false, errors });
      return;
    }
    res.json({
      valid: true,
      normalized: {
        ...normalized,
        verifiedUid: req.user?.uid ?? null,
      },
    });
  });

  // Server-side validation check for bulk expense batches (preserves verbatim text & amounts)
  app.post('/api/expenses/validate-bulk', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    const body = (req.body ?? {}) as { items?: unknown; role?: unknown; ownerId?: unknown };
    if ('role' in body && body.role !== undefined && body.role !== 'user') {
      res.status(403).json({ valid: false, error: 'Role assignment is not allowed.' });
      return;
    }
    if (
      typeof body.ownerId === 'string' &&
      body.ownerId.trim() !== '' &&
      body.ownerId.trim() !== req.user?.uid &&
      !isMasterAdminToken(req.user)
    ) {
      res.status(403).json({ valid: false, error: 'Cannot submit expenses for another user.' });
      return;
    }
    if (!Array.isArray(body.items) || body.items.length === 0) {
      res.status(400).json({ valid: false, error: 'At least one expense row is required.' });
      return;
    }
    if (body.items.length > 200) {
      res.status(400).json({ valid: false, error: 'Maximum 200 rows per bulk save.' });
      return;
    }
    const rowErrors: { index: number; errors: string[] }[] = [];
    body.items.forEach((item, index) => {
      const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      if (
        typeof obj.ownerId === 'string' &&
        obj.ownerId.trim() !== '' &&
        obj.ownerId.trim() !== req.user?.uid &&
        !isMasterAdminToken(req.user)
      ) {
        rowErrors.push({ index, errors: ['Cannot submit expenses for another user.'] });
        return;
      }
      const { errors } = validateSingleExpense(obj);
      if (errors.length > 0) {
        rowErrors.push({ index, errors });
      }
    });
    if (rowErrors.length > 0) {
      res.status(400).json({ valid: false, rowErrors });
      return;
    }
    res.json({ valid: true, count: body.items.length });
  });

  // Server-side verification for Master Admin user management actions
  app.post('/api/admin/verify', requireFirebaseAuth, requireMasterAdmin, (req: AuthedRequest, res: Response) => {
    res.json({
      authorized: true,
      role: 'admin',
      uid: req.user?.uid ?? null,
    });
  });

  // Server-side validation for creating a new user account (never logs or echoes passwords)
  app.post('/api/admin/users/validate', requireFirebaseAuth, requireMasterAdmin, (req: AuthedRequest, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const errors: string[] = [];

    const displayName = typeof body.displayName === 'string' ? body.displayName.trim() : '';
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const department = typeof body.department === 'string' ? body.department.trim() : '';
    const notes = typeof body.notes === 'string' ? body.notes.trim() : '';

    if (displayName.length < 1 || displayName.length > 80) {
      errors.push('Full name is required (max 80 characters).');
    }
    if (!USERNAME_RE.test(username)) {
      errors.push('Username must be 3-40 chars (lowercase letters, numbers, ., _, -).');
    }
    if (!EMAIL_RE.test(email) || email.length > 160) {
      errors.push('A valid email address is required.');
    }
    if (email === MASTER_ADMIN_EMAIL) {
      errors.push('Cannot create a duplicate account with the Master Admin email.');
    }
    if (password.length < 8) {
      errors.push('Password must be at least 8 characters.');
    }
    if (department.length > 80) {
      errors.push('Department must be 80 characters or fewer.');
    }
    if (notes.length > 300) {
      errors.push('Notes must be 300 characters or fewer.');
    }

    if (errors.length > 0) {
      res.status(400).json({ valid: false, errors });
      return;
    }

    res.json({
      valid: true,
      normalized: { displayName, username, email, department, notes },
    });
  });

  // Server-side formula-safe CSV export with UTF-8 BOM for Bengali & Excel support
  app.post('/api/reports/export', requireFirebaseAuth, (req: AuthedRequest, res: Response) => {
    const body = req.body as {
      title?: unknown;
      rows?: unknown;
      totalAmount?: unknown;
    };

    if (!Array.isArray(body.rows)) {
      res.status(400).json({ error: 'Report rows array is required.' });
      return;
    }
    if (body.rows.length > 5000) {
      res.status(400).json({ error: 'Export limit exceeded (max 5,000 rows).' });
      return;
    }

    // Enforce record-level isolation on server export unless caller is verified Master Admin
    if (!isMasterAdminToken(req.user)) {
      const callerUid = req.user?.uid;
      for (const item of body.rows) {
        if (typeof item !== 'object' || item === null) continue;
        const rowOwnerId = (item as Record<string, unknown>).ownerId;
        if (!callerUid || rowOwnerId !== callerUid) {
          res.status(403).json({ error: 'You may only export your own expense records.' });
          return;
        }
      }
    }

    const rawTitle = typeof body.title === 'string' ? body.title : 'expense-report';
    const safeFilename =
      rawTitle
        .toLowerCase()
        .replace(/[^a-z0-9-_]/g, '-')
        .replace(/-+/g, '-')
        .slice(0, 60) || 'expense-report';

    const headers = [
      'Expense Date',
      'Category',
      'Description',
      'Location / Route',
      'Amount (BDT)',
      'Owner',
      'Username',
      'Added By',
      'Last Edited By',
      'Notes',
    ];

    const csvLines: string[] = [headers.map(sanitizeCsvCell).join(',')];

    for (const item of body.rows) {
      if (typeof item !== 'object' || item === null) continue;
      const r = item as Record<string, unknown>;
      const amt = Number(r.amount);
      csvLines.push(
        [
          r.expenseDate ?? '',
          r.category ?? '',
          r.description ?? '',
          r.location ?? '',
          Number.isFinite(amt) ? amt.toFixed(2) : '0.00',
          r.ownerName ?? '',
          r.ownerUsername ?? '',
          r.createdByName ?? '',
          r.updatedByName ?? '',
          r.notes ?? '',
        ]
          .map(sanitizeCsvCell)
          .join(','),
      );
    }

    const totalNum = Number(body.totalAmount);
    if (Number.isFinite(totalNum)) {
      csvLines.push(
        ['', '', 'TOTAL (BDT)', '', totalNum.toFixed(2), '', '', '', '', '']
          .map(sanitizeCsvCell)
          .join(','),
      );
    }

    // UTF-8 BOM ensures Excel opens Bengali script properly
    const csvContent = `\uFEFF${csvLines.join('\r\n')}`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}.csv"`);
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(csvContent);
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Expense Manager server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
