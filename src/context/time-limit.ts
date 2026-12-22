import { createContext, Script } from 'node:vm';

const context = createContext({}) as { run?: () => unknown };
const script = new Script('run()');

/** Run synchronous code with a hard limit. Only a vm timeout can interrupt a running loop or regex. */
export function withTimeLimit<T>(milliseconds: number, run: () => T, onTimeout: () => T): T {
  context.run = run;
  try {
    return script.runInContext(context, { timeout: milliseconds }) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException | undefined)?.code !== 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw err;
    return onTimeout();
  } finally {
    context.run = undefined;
  }
}
