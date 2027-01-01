export function hasAuthoredSource(text: string, name: string): boolean {
  const [label, ...lines] = text.split('\n');
  return (
    label.startsWith(`[extension source TABL ${name} version=active representation=authored_source `) &&
    lines.some((line) => line.trim() && !line.startsWith('[extension source truncated;'))
  );
}

/** OAuth errors can append a private response body or callback description. */
export function failLogin(error: unknown): never {
  const message = error instanceof Error ? error.message : '';
  const reason = /^OAuth (?:token exchange failed \(\d{3}\)|callback timed out|authorization failed)/.exec(
    message,
  )?.[0];
  throw new Error(reason ?? 'BTP login failed');
}
