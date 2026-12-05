import { command, getRequestEvent } from '$app/server';
import { acceptThrow } from '../../lib/server/realtime';
import type { ThrowInput } from '../../lib/realtime/protocol';

/** Compatibility entry; the Cookie determines the participant, never sessionId. */
export const fire = command('unchecked', async (input: ThrowInput & { sessionId?: string }) =>
 acceptThrow(getRequestEvent(), input)
);
