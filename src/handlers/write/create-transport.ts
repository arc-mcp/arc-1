import type { AdtClient } from '../../adt/client.js';
import { AdtApiError, AdtSafetyError } from '../../adt/errors.js';
import { getTransportInfo } from '../../adt/transport.js';
import { logger } from '../../server/logger.js';

/** Shared single/batch preflight. Package authorization must precede this lookup. */
export async function resolveCreateTransport(
  client: AdtClient,
  objectUrl: string,
  packageName: string,
  minimalErrors: boolean,
): Promise<{ transport?: string; error?: string }> {
  // SAP reserves $-prefixed names for temporary local packages, not only $TMP.
  if (packageName.startsWith('$')) return {};
  // Without a request SAP refuses some types and records others (PROG, INTF, FUGR, ...) in one it generates.
  // A pinned create therefore needs a complete answer from SAP's check.
  const unconfirmed = client.safety.multiTargetWrite?.enabled
    ? `SAP did not confirm how package "${packageName}" records new objects. Check the package name, or pass a transport allowed by both server and destination.`
    : undefined;
  let info: Awaited<ReturnType<typeof getTransportInfo>>;
  try {
    info = await getTransportInfo(client.http, client.safety, objectUrl, packageName, 'I');
  } catch (error) {
    if (error instanceof AdtSafetyError || (error instanceof AdtApiError && [401, 403].includes(error.statusCode))) {
      throw error;
    }
    if (unconfirmed) return { error: minimalErrors ? unconfirmed : `${unconfirmed} ${(error as Error).message}` };
    // Optional on older systems.
    logger.warn('SAPWrite transport preflight unavailable; continuing without auto transport', {
      package: packageName,
      ...(error instanceof AdtApiError ? { statusCode: error.statusCode } : {}),
    });
    return {};
  }
  if (info.lockedTransport) return { transport: info.lockedTransport };
  // An incomplete answer also has an empty RECORDING; a complete one repeats the package.
  if (unconfirmed && (info.result !== 'S' || info.devclass.toUpperCase() !== packageName.toUpperCase()))
    return { error: unconfirmed };
  if (info.isLocal || !info.recording) return {};
  const existing =
    !minimalErrors && info.existingTransports.length
      ? `\nExisting transports: ${info.existingTransports
          .slice(0, 10)
          .map((item) => `${item.id}: ${item.description} (${item.owner})`)
          .join(', ')}`
      : '';
  return {
    error: `Package "${packageName}" requires a transport number for object creation, but none was provided. Use SAPTransport(action="list") or SAPTransport(action="create"), then retry with transport="<transport_id>".${existing}`,
  };
}
