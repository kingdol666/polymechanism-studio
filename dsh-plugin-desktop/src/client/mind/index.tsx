/** SciBrain page registration: sidebar launcher + keyed main page. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { ReactElement } from 'react'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { Brain } from 'lucide-react'
import { mindCopy } from './copy.ts'
import { MindPage, type MindPageInjected } from './MindPage.tsx'
import { installMindStyles } from './styles.ts'

const PANEL_ID = 'pm-mind'

function MindIcon({ size = 18 }: { size?: number }): ReactElement {
  return <Brain size={size} strokeWidth={1.65} aria-hidden="true" />
}

/** Register the SciBrain launcher and page for the Desktop client. */
export function applyMind(ctx: ClientContext): void {
  ctx.effect(() => installMindStyles(), 'dsh-plugin-desktop: research-mind styles')
  const face: MindPageInjected = { locale: ctx.locale }
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 30,
    label: () => mindCopy(ctx.locale.getSnapshot().active).title,
  }, MindIcon))
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: PANEL_ID,
    inject: () => face,
  }, MindPage))
}
