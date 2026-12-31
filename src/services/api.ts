import type {
  FileContentResponse,
  HealthResponse,
  InferredStaticFlowResponse,
  RepositoryAnalysis,
  RepositoryDependencies,
  RepositoryDetail,
  RepositoryQaResponse,
  RepositorySummary,
  SymbolCallersResponse,
} from '../types/repository';

async function parseJsonResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof data?.error === 'string'
        ? data.error
        : `Request failed with status ${res.status}`;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
  return parseJsonResponse<HealthResponse>(res);
}

export async function fetchRepositories(): Promise<RepositorySummary[]> {
  const res = await fetch('/api/repositories');
  const data = await parseJsonResponse<{ repositories: RepositorySummary[] }>(res);
  return data.repositories;
}

export async function fetchRepositoryDetail(id: string): Promise<RepositoryDetail> {
  const res = await fetch(`/api/repositories/${encodeURIComponent(id)}`);
  const data = await parseJsonResponse<{ repository: RepositoryDetail }>(res);
  return data.repository;
}

export async function fetchRepositoryFile(
  repoId: string,
  filePath: string
): Promise<FileContentResponse> {
  const params = new URLSearchParams({ path: filePath });
  const res = await fetch(
    `/api/repositories/${encodeURIComponent(repoId)}/file?${params.toString()}`
  );
  const data = await parseJsonResponse<{ file: FileContentResponse }>(res);
  return data.file;
}

export async function uploadRepositoryZip(
  file: File,
  onProgress?: (percent: number) => void
): Promise<RepositoryDetail> {
  const buffer = await file.arrayBuffer();
  const blob = new Blob([buffer], { type: file.type || 'application/zip' });
  const formData = new FormData();
  formData.append('file', blob, file.name);

  return new Promise<RepositoryDetail>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/repositories/upload', true);
    xhr.withCredentials = false;

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        const percent = Math.min(100, Math.round((event.loaded / event.total) * 100));
        onProgress(percent);
      }
    };

    xhr.onload = () => {
      let parsed: { repository?: RepositoryDetail; error?: string } = {};
      try {
        parsed = xhr.responseText ? JSON.parse(xhr.responseText) : {};
      } catch {
        parsed = {};
      }

      if (xhr.status >= 200 && xhr.status < 300 && parsed.repository) {
        resolve(parsed.repository);
        return;
      }

      const message =
        typeof parsed.error === 'string'
          ? parsed.error
          : `Upload failed with status ${xhr.status || 'unknown'}.`;
      reject(new Error(message));
    };

    xhr.onerror = async () => {
      try {
        const probe = await fetch('/api/health', {
          credentials: 'same-origin',
          redirect: 'manual',
        });
        if (probe.type === 'opaqueredirect') {
          reject(
            new Error(
              'Preview session authentication redirected the upload request. Reload the preview page and try uploading again.'
            )
          );
          return;
        }
        if (!probe.ok) {
          reject(
            new Error(
              `Backend server returned status ${probe.status} during connectivity check.`
            )
          );
          return;
        }
      } catch {
        reject(
          new Error(
            'Unable to reach the backend server at /api/repositories/upload. Verify the development server is running.'
          )
        );
        return;
      }

      reject(
        new Error(
          'Network error interrupted the ZIP upload request before the server responded.'
        )
      );
    };

    xhr.onabort = () => {
      reject(new Error('ZIP upload was cancelled.'));
    };

    xhr.send(formData);
  });
}

export async function submitGithubImport(url: string): Promise<RepositoryDetail> {
  const res = await fetch('/api/repositories/import-github', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  const data = await parseJsonResponse<{ repository: RepositoryDetail }>(res);
  return data.repository;
}

export async function deleteRepository(id: string): Promise<void> {
  const res = await fetch(`/api/repositories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  await parseJsonResponse<{ deleted: boolean }>(res);
}

export async function fetchRepositoryAnalysis(
  repoId: string,
  refresh = false
): Promise<RepositoryAnalysis> {
  const query = refresh ? '?refresh=true' : '';
  const res = await fetch(
    `/api/repositories/${encodeURIComponent(repoId)}/analysis${query}`
  );
  const data = await parseJsonResponse<{ analysis: RepositoryAnalysis }>(res);
  return data.analysis;
}

export async function triggerRepositoryAnalysis(
  repoId: string
): Promise<RepositoryAnalysis> {
  const res = await fetch(
    `/api/repositories/${encodeURIComponent(repoId)}/analyze`,
    { method: 'POST' }
  );
  const data = await parseJsonResponse<{ analysis: RepositoryAnalysis }>(res);
  return data.analysis;
}

export async function fetchRepositoryDependencies(
  repoId: string,
  refresh = false
): Promise<RepositoryDependencies> {
  const query = refresh ? '?refresh=true' : '';
  const res = await fetch(
    `/api/repositories/${encodeURIComponent(repoId)}/dependencies${query}`
  );
  const data = await parseJsonResponse<{ dependencies: RepositoryDependencies }>(res);
  return data.dependencies;
}

export async function triggerDependencyAnalysis(
  repoId: string
): Promise<RepositoryDependencies> {
  const res = await fetch(
    `/api/repositories/${encodeURIComponent(repoId)}/dependencies/analyze`,
    { method: 'POST' }
  );
  const data = await parseJsonResponse<{ dependencies: RepositoryDependencies }>(res);
  return data.dependencies;
}

export async function fetchSymbolCallers(
  repoId: string,
  params: { symbolId?: string; symbolName?: string; filePath?: string }
): Promise<SymbolCallersResponse> {
  const search = new URLSearchParams();
  if (params.symbolId) search.set('symbolId', params.symbolId);
  if (params.symbolName) search.set('symbol', params.symbolName);
  if (params.filePath) search.set('filePath', params.filePath);

  const res = await fetch(
    `/api/repositories/${encodeURIComponent(repoId)}/callers?${search.toString()}`
  );
  const data = await parseJsonResponse<{ callers: SymbolCallersResponse }>(res);
  return data.callers;
}

export async function fetchInferredFlow(
  repoId: string,
  entryFile?: string
): Promise<InferredStaticFlowResponse> {
  const search = new URLSearchParams();
  if (entryFile) search.set('entryFile', entryFile);
  const query = search.toString() ? `?${search.toString()}` : '';

  const res = await fetch(
    `/api/repositories/${encodeURIComponent(repoId)}/flow${query}`
  );
  const data = await parseJsonResponse<{ flow: InferredStaticFlowResponse }>(res);
  return data.flow;
}

export async function askRepositoryQuestion(
  repoId: string,
  payload: { question: string; activeFilePath?: string }
): Promise<RepositoryQaResponse> {
  const res = await fetch(`/api/repositories/${encodeURIComponent(repoId)}/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonResponse<{ answer: RepositoryQaResponse }>(res);
  return data.answer;
}

export async function fetchRepositoryQaHistory(
  repoId: string
): Promise<RepositoryQaResponse[]> {
  const res = await fetch(
    `/api/repositories/${encodeURIComponent(repoId)}/ask/history`
  );
  const data = await parseJsonResponse<{ history: RepositoryQaResponse[] }>(res);
  return data.history;
}

export async function clearRepositoryQaHistory(repoId: string): Promise<void> {
  const res = await fetch(
    `/api/repositories/${encodeURIComponent(repoId)}/ask/history`,
    { method: 'DELETE' }
  );
  await parseJsonResponse<{ cleared: boolean }>(res);
}

