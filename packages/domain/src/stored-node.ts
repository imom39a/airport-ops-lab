/** Node-only service entrypoint. The browser-shared package root remains linear. */
import { prepareStoredTransition as prepare } from './transition-core.ts';
import { storedGraphInspection } from './stored-inspection-node.ts';
export function prepareStoredTransition(raw: string) {
  return prepare(raw, storedGraphInspection);
}
