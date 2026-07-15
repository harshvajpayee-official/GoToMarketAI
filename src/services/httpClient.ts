import axios, { AxiosError } from 'axios';

export interface HttpClientOptions {
  maxRetries?: number;
  baseDelay?: number;
  timeout?: number;
}

const getProxyUrls = (): string[] => {
  const raw = process.env.SCRAPE_PROXY_URLS || process.env.PROXY_URLS || '';
  return raw
    .split(/[,;\s]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
};

const parseProxyUrl = (proxyUrl: string) => {
  try {
    const parsed = new URL(proxyUrl);
    return {
      host: parsed.hostname,
      port: Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80)),
      auth:
        parsed.username || parsed.password
          ? {
              username: decodeURIComponent(parsed.username),
              password: decodeURIComponent(parsed.password),
            }
          : undefined,
    };
  } catch {
    return undefined;
  }
};

/**
 * Realistic browser headers to avoid rate limiting and bot detection
 */
const getBrowserHeaders = (referer?: string) => ({
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Accept-Encoding': 'gzip, deflate, br',
  'DNT': '1',
  'Referer': referer || 'https://www.google.com/',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Upgrade-Insecure-Requests': '1',
  'Cache-Control': 'max-age=0',
});

/**
 * Calculate exponential backoff with jitter
 * Example: [1000, 2000, 4000, 8000] with random jitter
 */
const calculateBackoff = (attempt: number, baseDelay: number = 1000): number => {
  const exponentialDelay = baseDelay * Math.pow(2, attempt);
  const jitter = Math.random() * (exponentialDelay * 0.1); // ±10% jitter
  return exponentialDelay + jitter;
};

const getAxiosProxyConfig = (proxyUrl: string) => {
  const parsed = parseProxyUrl(proxyUrl);
  if (!parsed) return undefined;
  return {
    host: parsed.host,
    port: parsed.port,
    auth: parsed.auth,
  };
};

/**
 * Robust HTTP GET with retry logic, realistic headers, and smart backoff
 * - Auto-retries with proxies when available
 * - Fails fast on 429 if no proxy pool is configured
 * - Uses realistic browser headers to avoid bot detection
 */
export const robustGet = async (
  url: string,
  options: HttpClientOptions = {}
): Promise<string> => {
  const maxRetries = options.maxRetries || 3;
  const baseDelay = options.baseDelay || 1000;
  const timeout = options.timeout || 10000;
  const proxyUrls = getProxyUrls();

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const proxyUrl = proxyUrls.length > 0 ? proxyUrls[attempt % proxyUrls.length] : undefined;

    try {
      console.log(
        `[HTTP] Fetching ${url} (attempt ${attempt + 1}/${maxRetries + 1})${
          proxyUrl ? ` via proxy ${proxyUrl}` : ''
        }`
      );

      const axiosConfig: any = {
        timeout,
        headers: getBrowserHeaders(url),
        maxRedirects: 5,
        validateStatus: (status: number) => status < 500, // Don't throw on 4xx
      };

      if (proxyUrl) {
        const proxyConfig = getAxiosProxyConfig(proxyUrl);
        if (proxyConfig) {
          axiosConfig.proxy = proxyConfig;
        }
      }

      const response = await axios.get(url, axiosConfig);

      if (response.status === 429) {
        if (proxyUrls.length > 0 && attempt < maxRetries) {
          console.warn(
            `[HTTP] Rate limited (429) on ${url}. Retrying immediately with next proxy...`
          );
          continue;
        }

        console.warn(
          `[HTTP] Rate limited (429) on ${url} and no proxy pool configured. Skipping this URL.`
        );
        throw new Error(`HTTP 429 rate limited for ${url}`);
      }

      if (response.status >= 400 && response.status < 500) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      console.log(`[HTTP] Successfully fetched ${url}`);
      return response.data;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      const axiosError = error as AxiosError;
      const isRateLimited = axiosError?.response?.status === 429;
      const isRetryable =
        !isRateLimited &&
        (axiosError?.code === 'ECONNRESET' ||
          axiosError?.code === 'ETIMEDOUT' ||
          (error instanceof Error && error.message.includes('timeout')));

      if (attempt < maxRetries && isRetryable) {
        const waitTime = calculateBackoff(attempt, baseDelay);
        console.warn(
          `[HTTP] Error on ${url}: ${lastError.message}. Retrying in ${Math.round(waitTime)}ms...`
        );
        await new Promise((resolve) => setTimeout(resolve, waitTime));
        continue;
      }

      console.error(
        `[HTTP] Failed to fetch ${url} after ${attempt + 1} attempts: ${lastError.message}`
      );
      throw lastError;
    }
  }

  throw lastError || new Error(`Failed to fetch ${url} after ${maxRetries + 1} attempts`);
};
