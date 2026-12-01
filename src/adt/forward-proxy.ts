import { type Dispatcher, EnvHttpProxyAgent, errors, Pool } from 'undici';
import { AdtNetworkError } from './errors.js';

export function createForwardProxyDispatcher(insecure: boolean | undefined): EnvHttpProxyAgent | undefined {
  const httpProxy = process.env.http_proxy ?? process.env.HTTP_PROXY;
  const httpsProxy = process.env.https_proxy ?? process.env.HTTPS_PROXY;
  if (!httpProxy && !httpsProxy) return undefined;

  const sapTls = insecure ? { rejectUnauthorized: false } : undefined;
  try {
    return new EnvHttpProxyAgent({
      httpProxy,
      httpsProxy,
      proxyTunnel: false,
      connect: sapTls, // Direct requests selected by NO_PROXY.
      requestTls: sapTls, // SAP TLS inside CONNECT. Proxy TLS keeps the platform defaults.
      // Undici's absolute-form wrapper calls the factory with only its connector.
      // Set timeouts here so ARC-1's request signal controls long operations in every branch.
      factory: (origin, options) => new Pool(origin, { ...options, headersTimeout: 0, bodyTimeout: 0 }),
    });
  } catch {
    // URL/URI parsing errors can retain the original value, including proxy credentials.
    throw new AdtNetworkError('Invalid HTTP_PROXY or HTTPS_PROXY value. Use an absolute http:// or https:// URL.');
  }
}

export function rethrowProxyConnectError(error: unknown, dispatcher: Dispatcher | undefined): never {
  const cause = error instanceof TypeError && error.cause instanceof Error ? error.cause.cause : undefined;
  if (cause && dispatcher instanceof EnvHttpProxyAgent && cause instanceof errors.RequestAbortedError) {
    // Undici wraps CONNECT rejections in a generic cancellation and keeps the status in the inner error text.
    const status = /^Proxy response \(([1-5][0-9]{2})\) !== 200 when HTTP Tunneling$/.exec(cause.message)?.[1];
    if (status) throw new Error(`The outbound proxy rejected HTTPS CONNECT (HTTP ${status}).`);
  }
  throw error;
}
