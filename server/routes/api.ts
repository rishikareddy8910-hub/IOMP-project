import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type { HealthResponse } from '../../src/types/repository.ts';
import {
  downloadPublicGithubArchive,
  GithubImportError,
  parseAndValidateGithubUrl,
} from '../services/githubImporter.ts';
import {
  analyzeRepositoryById,
  analyzeRepositoryDependenciesById,
  askRepositoryQuestion,
  clearRepositoryQaHistory,
  deleteRepositoryById,
  getRepositoryAnalysis,
  getRepositoryById,
  getRepositoryDependencies,
  getRepositoryFile,
  getRepositoryInferredFlow,
  getRepositoryQaHistory,
  ingestZipRepository,
  listRepositories,
  lookupRepositorySymbolCallers,
} from '../services/repositoryStore.ts';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const isZipExtension = file.originalname.toLowerCase().endsWith('.zip');
    const allowedMimes = [
      'application/zip',
      'application/x-zip-compressed',
      'application/x-zip',
      'application/octet-stream',
    ];
    if (!isZipExtension && !allowedMimes.includes(file.mimetype)) {
      cb(new Error('Only .zip archive files are supported.'));
      return;
    }
    cb(null, true);
  },
});

export function createApiRouter(): express.Router {
  const router = express.Router();

  router.get('/health', (_req: Request, res: Response) => {
    const payload: HealthResponse = {
      status: 'ok',
      service: 'CodeCompass Backend API',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.floor(process.uptime()),
      capabilities: {
        zipUpload: true,
        githubImport: true,
        treeSitterParsing: true,
        dependencyGraph: true,
        aiAssistant: true,
      },
    };
    res.json(payload);
  });

  router.get('/repositories', (_req: Request, res: Response) => {
    const repositories = listRepositories();
    res.json({ repositories });
  });

  router.get('/repositories/:id', (req: Request, res: Response) => {
    const repo = getRepositoryById(req.params.id);
    if (!repo) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    res.json({ repository: repo });
  });

  router.get('/repositories/:id/file', (req: Request, res: Response) => {
    const filePath = typeof req.query.path === 'string' ? req.query.path : '';
    if (!filePath) {
      res.status(400).json({ error: 'Missing required query parameter: path' });
      return;
    }
    const file = getRepositoryFile(req.params.id, filePath);
    if (!file) {
      res.status(404).json({ error: 'File not found in repository.' });
      return;
    }
    res.json({ file });
  });

  router.get('/repositories/:id/analysis', (req: Request, res: Response) => {
    const refresh = req.query.refresh === 'true';
    const analysis = getRepositoryAnalysis(req.params.id, refresh);
    if (!analysis) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    res.json({ analysis });
  });

  router.post('/repositories/:id/analyze', (req: Request, res: Response) => {
    const analysis = analyzeRepositoryById(req.params.id);
    if (!analysis) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    console.log(
      `[CodeCompass Analysis] Analyzed ${req.params.id}: ${analysis.functionCount} functions, ${analysis.classCount} classes, ${analysis.methodCount} methods`
    );
    res.json({ analysis });
  });

  router.get('/repositories/:id/dependencies', (req: Request, res: Response) => {
    const refresh = req.query.refresh === 'true';
    const dependencies = getRepositoryDependencies(req.params.id, refresh);
    if (!dependencies) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    res.json({ dependencies });
  });

  router.post('/repositories/:id/dependencies/analyze', (req: Request, res: Response) => {
    const dependencies = analyzeRepositoryDependenciesById(req.params.id);
    if (!dependencies) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    console.log(
      `[CodeCompass Dependencies] Analyzed ${req.params.id}: ${dependencies.edgeCount} internal edges, ${dependencies.externalDependencyCount} external, ${dependencies.missingDependencyCount} missing`
    );
    res.json({ dependencies });
  });

  router.get('/repositories/:id/callers', (req: Request, res: Response) => {
    const symbolId = typeof req.query.symbolId === 'string' ? req.query.symbolId.trim() : '';
    const rawName =
      typeof req.query.symbol === 'string'
        ? req.query.symbol
        : typeof req.query.symbolName === 'string'
          ? req.query.symbolName
          : '';
    const symbolName = rawName.trim();
    const filePath = typeof req.query.filePath === 'string' ? req.query.filePath.trim() : '';

    if (!symbolId && !symbolName) {
      res.status(400).json({
        error: 'Provide a symbolId or symbol query parameter to look up callers and usages.',
      });
      return;
    }

    const callers = lookupRepositorySymbolCallers(req.params.id, {
      symbolId: symbolId || undefined,
      symbolName: symbolName || undefined,
      filePath: filePath || undefined,
    });
    if (!callers) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }

    res.json({ callers });
  });

  router.get('/repositories/:id/flow', (req: Request, res: Response) => {
    const entryFile =
      typeof req.query.entryFile === 'string' ? req.query.entryFile.trim() : undefined;
    const flow = getRepositoryInferredFlow(req.params.id, entryFile || undefined);
    if (!flow) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }

    res.json({ flow });
  });

  router.get('/repositories/:id/ask/history', (req: Request, res: Response) => {
    const history = getRepositoryQaHistory(req.params.id);
    if (!history) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    res.json({ history });
  });

  router.delete('/repositories/:id/ask/history', (req: Request, res: Response) => {
    const cleared = clearRepositoryQaHistory(req.params.id);
    if (!cleared) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    res.json({ cleared: true });
  });

  router.post('/repositories/:id/ask', async (req: Request, res: Response) => {
    const rawQuestion = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    const activeFilePath =
      typeof req.body?.activeFilePath === 'string' ? req.body.activeFilePath.trim() : undefined;

    if (!rawQuestion) {
      res.status(400).json({ error: 'Enter a question about the repository.' });
      return;
    }

    if (rawQuestion.length > 2000) {
      res.status(400).json({ error: 'Question must be 2,000 characters or fewer.' });
      return;
    }

    try {
      const answer = await askRepositoryQuestion(req.params.id, {
        question: rawQuestion,
        activeFilePath: activeFilePath || undefined,
      });

      if (!answer) {
        res.status(404).json({ error: 'Repository not found.' });
        return;
      }

      res.json({ answer });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to process repository question.';
      console.error('[CodeCompass Q&A Error]', err);
      res.status(500).json({ error: message });
    }
  });

  router.post(
    '/repositories/upload',
    (req: Request, res: Response, next: NextFunction) => {
      upload.single('file')(req, res, (err: unknown) => {
        if (err) {
          if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({
              error: 'ZIP archive exceeds the 25 MB maximum upload size.',
            });
            return;
          }
          const message = err instanceof Error ? err.message : 'File upload failed.';
          res.status(400).json({ error: message });
          return;
        }
        next();
      });
    },
    (req: Request, res: Response) => {
      if (!req.file) {
        console.warn('[CodeCompass Upload] Request received without a file field.');
        res.status(400).json({ error: 'No ZIP file was provided.' });
        return;
      }

      if (!req.file.originalname.toLowerCase().endsWith('.zip')) {
        console.warn(`[CodeCompass Upload] Rejected non-ZIP file: ${req.file.originalname}`);
        res.status(400).json({ error: 'Uploaded file must have a .zip extension.' });
        return;
      }

      try {
        console.log(
          `[CodeCompass Upload] Processing "${req.file.originalname}" (${req.file.size} bytes, mime=${req.file.mimetype})`
        );
        const repository = ingestZipRepository(req.file.buffer, req.file.originalname);
        console.log(
          `[CodeCompass Upload] Extracted "${repository.name}" (${repository.fileCount} files, ${repository.directoryCount} folders)`
        );
        res.status(201).json({ repository });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Failed to process ZIP archive.';
        console.error(`[CodeCompass Upload] Extraction failed: ${message}`);
        res.status(400).json({ error: message });
      }
    }
  );

  const handleGithubImport = async (req: Request, res: Response) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';

    try {
      const parsed = parseAndValidateGithubUrl(rawUrl);
      console.log(
        `[CodeCompass GitHub Import] Fetching ${parsed.canonicalUrl}`
      );
      const archiveBuffer = await downloadPublicGithubArchive(parsed);
      console.log(
        `[CodeCompass GitHub Import] Downloaded ${parsed.displayName} (${archiveBuffer.length} bytes)`
      );

      const repository = ingestZipRepository(archiveBuffer, parsed.archiveFilename, {
        sourceType: 'github',
        displayName: parsed.branch
          ? `${parsed.displayName} (${parsed.branch})`
          : parsed.displayName,
        sourceUrl: parsed.canonicalUrl,
        branch: parsed.branch,
      });

      console.log(
        `[CodeCompass GitHub Import] Imported "${repository.name}" (${repository.fileCount} files, ${repository.directoryCount} folders)`
      );
      res.status(201).json({ repository });
    } catch (err) {
      if (err instanceof GithubImportError) {
        console.warn(`[CodeCompass GitHub Import] Rejected (${err.statusCode}): ${err.message}`);
        res.status(err.statusCode).json({ error: err.message });
        return;
      }

      const message =
        err instanceof Error ? err.message : 'Failed to import GitHub repository.';
      const isTooLarge =
        message.includes('maximum limit') || message.includes('100 MB safety limit');
      console.error(`[CodeCompass GitHub Import] Failed: ${message}`);
      res.status(isTooLarge ? 413 : 400).json({ error: message });
    }
  };

  router.post('/repositories/import-github', handleGithubImport);
  router.post('/repositories/github', handleGithubImport);

  router.delete('/repositories/:id', (req: Request, res: Response) => {
    const deleted = deleteRepositoryById(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Repository not found.' });
      return;
    }
    res.json({ deleted: true });
  });

  router.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Internal server error.';
    console.error('[CodeCompass API Error]', err);
    res.status(500).json({ error: message });
  });

  return router;
}
