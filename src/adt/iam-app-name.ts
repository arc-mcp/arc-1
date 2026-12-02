export function isIamAppName(name: unknown): name is string {
  return typeof name === 'string' && name.length <= 120 && /^(?:\/[a-z0-9_]+\/)?[a-z0-9_$-]+$/i.test(name);
}
