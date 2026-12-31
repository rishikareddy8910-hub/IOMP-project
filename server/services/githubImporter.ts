export const MAX_GITHUB_ARCHIVE_BYTES = 25 * 1024 * 1024; // 25 MB
const GITHUB_DOWNLOAD_TIMEOUT_MS = 25_000;
const MAX_REDIRECTS = 3;

const ALLOWED_GITHUB_HOSTS = new Set(['api.github.com', 'codeload.github.com']);
const OWNER_REGEX = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
const REPO_REGEX = /^[A-Za-z0-9._-]{1,100}$/;
const BRANCH_REGEX = /^[A-Za-z0-9._\-/]{1,120}$/;

export interface ParsedGithubRepoUrl {
  owner: string;
  repo: string;
  branch?: string;
  canonicalUrl: string;
  displayName: string;
  archiveFilename: string;
}

export class GithubImportError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode: number) {
    super(message);
    this.name = 'GithubImportError';
    this.statusCode = statusCode;
  }
}

export function parseAndValidateGithubUrl(rawUrl: string): ParsedGithubRepoUrl {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new GithubImportError(
      'Enter a public GitHub repository URL (for example, https://github.com/owner/repo).',
      400
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new GithubImportError(
      'Enter a valid HTTPS GitHub URL (for example, https://github.com/owner/repo).',
      400
    );
  }

  if (parsed.protocol !== 'https:') {
    throw new GithubImportError(
      'Only HTTPS public GitHub repository URLs are allowed (https://github.com/owner/repo).',
      400
    );
  }

  if (parsed.username || parsed.password) {
    throw new GithubImportError(
      'Repository URLs must not include embedded usernames or tokens.',
      400
    );
  }

  if (parsed.port && parsed.port !== '443') {
    throw new GithubImportError('Non-standard ports are not allowed.', 400);
  }

  if (parsed.hostname.toLowerCase() !== 'github.com') {
    throw new GithubImportError(
      'Only public github.com repository URLs are supported.',
      400
    );
  }

  const segments = parsed.pathname
    .split('/')
    .filter((seg) => seg.length > 0);

  if (segments.length < 2) {
    throw new GithubImportError(
      'Include both the owner and repository name (https://github.com/owner/repo).',
      400
    );
  }

  if (segments.some((seg) => seg === '.' || seg === '..' || seg.includes('\0'))) {
    throw new GithubImportError('Invalid path segments in GitHub repository URL.', 400);
  }

  let owner: string;
  let rawRepo: string;
  try {
    owner = decodeURIComponent(segments[0]);
    rawRepo = decodeURIComponent(segments[1]);
  } catch {
    throw new GithubImportError('Invalid URL encoding in GitHub repository URL.', 400);
  }

  const repo = rawRepo.replace(/\.git$/i, '');

  if (!OWNER_REGEX.test(owner)) {
    throw new GithubImportError('Invalid GitHub owner or organization name.', 400);
  }

  if (!REPO_REGEX.test(repo) || repo === '.' || repo === '..' || repo.includes('..')) {
    throw new GithubImportError('Invalid GitHub repository name.', 400);
  }

  let branch: string | undefined;
  if (segments.length > 2) {
    if (segments[2] !== 'tree' || segments.length < 4) {
      throw new GithubImportError(
        'Supported URL formats are https://github.com/owner/repo and https://github.com/owner/repo/tree/branch.',
        400
      );
    }

    let decodedBranch: string;
    try {
      decodedBranch = segments.slice(3).map((seg) => decodeURIComponent(seg)).join('/');
    } catch {
      throw new GithubImportError('Invalid URL encoding in branch name.', 400);
    }

    const branchParts = decodedBranch.split('/');
    if (
      !BRANCH_REGEX.test(decodedBranch) ||
      decodedBranch.startsWith('/') ||
      decodedBranch.endsWith('/') ||
      decodedBranch.includes('..') ||
      decodedBranch.includes('\\') ||
      decodedBranch.includes('\0') ||
      branchParts.some((part) => !part || part === '.' || part === '..')
    ) {
      throw new GithubImportError('Invalid branch name in GitHub URL.', 400);
    }

    branch = decodedBranch;
  }

  const canonicalUrl = branch
    ? `https://github.com/${owner}/${repo}/tree/${branch}`
    : `https://github.com/${owner}/${repo}`;

  return {
    owner,
    repo,
    branch,
    canonicalUrl,
    displayName: `${owner}/${repo}`,
    archiveFilename: `${owner}-${repo}${branch ? `-${branch.replace(/\//g, '-')}` : ''}.zip`,
  };
}

function validateAllowedFetchUrl(urlString: string): URL {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    throw new GithubImportError('Received an invalid redirect URL from GitHub.', 502);
  }

  if (url.protocol !== 'https:') {
    throw new GithubImportError('Blocked a non-HTTPS redirect from GitHub.', 502);
  }
  if (url.username || url.password) {
    throw new GithubImportError('Blocked an unexpected authenticated redirect URL.', 502);
  }
  if (url.port && url.port !== '443') {
    throw new GithubImportError('Blocked a redirect to a non-standard port.', 502);
  }
  if (!ALLOWED_GITHUB_HOSTS.has(url.hostname.toLowerCase())) {
    throw new GithubImportError(
      'Blocked a redirect outside allowed GitHub archive hosts.',
      502
    );
  }

  return url;
}

function encodeRefPath(ref: string): string {
  return ref
    .split('/')
    .map((part) => encodeURIComponent(part))
    .join('/');
}

async function fetchWithAllowlistedRedirects(
  initialUrl: string,
  signal: AbortSignal
): Promise<Response> {
  let currentUrl = validateAllowedFetchUrl(initialUrl).toString();

  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    const response = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      signal,
      headers: {
        'User-Agent': 'CodeCompass-Repository-Importer',
        Accept: 'application/vnd.github+json, application/zip, */*',
      },
    });

    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const location = response.headers.get('location');
      if (!location) {
        throw new GithubImportError('GitHub returned an incomplete redirect response.', 502);
      }
      if (redirects >= MAX_REDIRECTS) {
        throw new GithubImportError('Too many redirects while downloading GitHub archive.', 502);
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = validateAllowedFetchUrl(nextUrl).toString();
      continue;
    }

    return response;
  }

  throw new GithubImportError('Too many redirects while downloading GitHub archive.', 502);
}

async function readResponseBufferWithLimit(
  response: Response,
  maxBytes: number
): Promise<Buffer> {
  const contentLengthHeader = response.headers.get('content-length');
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new GithubImportError(
        'This GitHub repository archive exceeds the 25 MB import limit.',
        413
      );
    }
  }

  if (!response.body) {
    throw new GithubImportError('GitHub returned an empty archive response.', 502);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new GithubImportError(
          'This GitHub repository archive exceeds the 25 MB import limit.',
          413
        );
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  if (totalBytes === 0) {
    throw new GithubImportError('The downloaded GitHub archive was empty.', 502);
  }

  return Buffer.concat(chunks, totalBytes);
}

function mapGithubHttpError(response: Response, parsed: ParsedGithubRepoUrl): GithubImportError {
  const rateLimitRemaining = response.headers.get('x-ratelimit-remaining');
  if (
    response.status === 429 ||
    (response.status === 403 && rateLimitRemaining === '0')
  ) {
    return new GithubImportError(
      'GitHub API rate limit reached. Wait a few minutes and try again, or upload a .zip archive instead.',
      429
    );
  }

  if (response.status === 404) {
    const target = parsed.branch
      ? `Repository "${parsed.displayName}" or branch "${parsed.branch}"`
      : `Repository "${parsed.displayName}"`;
    return new GithubImportError(
      `${target} was not found, or it is private. Only public GitHub repositories can be imported.`,
      404
    );
  }

  if (response.status === 403) {
    return new GithubImportError(
      'GitHub denied access to this repository. Make sure it is public and not rate-limited.',
      403
    );
  }

  if (response.status === 451) {
    return new GithubImportError(
      'This GitHub repository is unavailable due to legal restrictions.',
      451
    );
  }

  return new GithubImportError(
    `GitHub returned status ${response.status} while downloading the repository archive.`,
    502
  );
}

export async function downloadPublicGithubArchive(
  parsed: ParsedGithubRepoUrl
): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GITHUB_DOWNLOAD_TIMEOUT_MS);

  try {
    const candidateUrls: string[] = [];

    if (parsed.branch) {
      const encodedRef = encodeRefPath(parsed.branch);
      // Try codeload directly for branches to avoid consuming API rate limit quota;
      // fall back to zipball API if the ref is a tag or commit SHA.
      candidateUrls.push(
        `https://codeload.github.com/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/zip/refs/heads/${encodedRef}`
      );
      candidateUrls.push(
        `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/zipball/${encodedRef}`
      );
    } else {
      candidateUrls.push(
        `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/zipball`
      );
    }

    let lastResponse: Response | null = null;

    for (let i = 0; i < candidateUrls.length; i += 1) {
      const response = await fetchWithAllowlistedRedirects(candidateUrls[i], controller.signal);
      if (response.ok) {
        return await readResponseBufferWithLimit(response, MAX_GITHUB_ARCHIVE_BYTES);
      }

      lastResponse = response;
      const canFallback = i < candidateUrls.length - 1 && response.status === 404;
      if (!canFallback) {
        break;
      }
    }

    if (lastResponse) {
      throw mapGithubHttpError(lastResponse, parsed);
    }

    throw new GithubImportError('Could not download the GitHub repository archive.', 502);
  } catch (err) {
    if (err instanceof GithubImportError) {
      throw err;
    }

    if (err instanceof Error && err.name === 'AbortError') {
      throw new GithubImportError(
        'Downloading the GitHub repository timed out. Try a smaller repository or upload a .zip archive instead.',
        504
      );
    }

    throw new GithubImportError(
      'Could not reach GitHub right now. Check the repository URL or upload a .zip archive instead.',
      502
    );
  } finally {
    clearTimeout(timer);
  }
}
