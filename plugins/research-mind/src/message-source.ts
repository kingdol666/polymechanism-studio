/** SciBrain's declared user-message source (the harness `MessageSourceMap` is merge-extensible:
 * every producer declares its own kind, so consumers can attribute context blocks). */

import type { ContextFormed } from '@deepseek-ai/dsh-llm'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    scibrain: { kind: 'scibrain' } & ContextFormed
  }
}

/** Source kind carried by every message SciBrain injects or sends. */
export const SCIBRAIN_SOURCE = 'scibrain' as const

/** Section name of the turn-start association block. */
export const ASSOCIATION_SECTION = 'scibrain:association' as const
