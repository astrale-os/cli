import type { AgentContextUsage, AgentEvent, AgentRun } from '@shared/contracts/agent'
import type { InstallRun } from '@shared/contracts/dependencies'
import type { StudioEvent } from '@shared/contracts/runtime'

import { useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'

import { scenariosWritten } from '@/studio/data/use-scenarios'
import { useProjectView } from '@/studio/project/store'

import { useAgentLive } from './agent'
import { qk, versionsKeys } from './api'
import { useInvalidateDomain } from './hooks'
import { putInstallOutput, putInstallRun } from './installs'
import { startAgainAtProject } from './reopen'
import { useRefreshed } from './repositories'
import { useEventStream } from './sse'

export type StudioEventEffect =
  | { type: 'invalidate-domain'; domainId: string }
  /** the Studio may read another folder than the page last read: a reconnect */
  | { type: 'invalidate-folder' }
  | { type: 'invalidate-project-domains' }
  | { type: 'invalidate-project' }
  | { type: 'invalidate-installs' }
  | { type: 'invalidate-repositories' }
  /** a fast-forward moved these Domains' code under the person: their cards or frames glow, once */
  | { type: 'mark-refreshed'; domainIds: readonly string[] }
  | { type: 'put-install-run'; run: InstallRun }
  | { type: 'put-install-output'; root: string; lines: readonly string[] }
  /** the Studio reads another folder: the page starts again from its Project level */
  | { type: 'reopen' }
  | { type: 'invalidate-agent'; chatId?: string }
  | { type: 'invalidate-agent-history'; chatId?: string }
  | { type: 'invalidate-chats' }
  | { type: 'invalidate-datasets'; domainId: string }
  | { type: 'read-scenarios'; domainId: string; revisions: Readonly<Record<string, number>> }
  | { type: 'put-agent-event'; chatId: string; runId: string; event: AgentEvent }
  | { type: 'put-agent-context'; chatId: string; runId: string; context: AgentContextUsage }
  | {
      type: 'put-agent-draft'
      chatId: string
      runId: string
      id: string
      offset: number
      text: string
    }
  | { type: 'synchronize-agent-run'; run: AgentRun }

/** Pure policy table for translating one server event into client synchronizations. */
export function studioEventEffects(event: StudioEvent): StudioEventEffect[] {
  switch (event.type) {
    case 'hello':
      return [
        ...event.domains.map((domainId): StudioEventEffect => ({
          type: 'invalidate-domain',
          domainId,
        })),
        // what the Project read holds may have changed while the page was not listening
        { type: 'invalidate-project' },
        { type: 'invalidate-folder' },
        { type: 'invalidate-agent' },
        { type: 'invalidate-agent-history' },
        { type: 'invalidate-chats' },
        { type: 'invalidate-installs' },
        { type: 'invalidate-repositories' },
      ]
    case 'project-domains':
      return [{ type: 'invalidate-project-domains' }]
    case 'project':
      return [{ type: 'invalidate-project' }]
    case 'folder':
      return [{ type: 'reopen' }]
    case 'agent-event':
      return [
        {
          type: 'put-agent-event',
          chatId: event.chatId,
          runId: event.runId,
          event: event.event,
        },
      ]
    case 'agent-draft':
      return [
        {
          type: 'put-agent-draft',
          chatId: event.chatId,
          runId: event.runId,
          id: event.id,
          offset: event.offset,
          text: event.text,
        },
      ]
    case 'agent-context':
      return [
        {
          type: 'put-agent-context',
          chatId: event.chatId,
          runId: event.runId,
          context: event.context,
        },
      ]
    case 'agent-run': {
      const effects: StudioEventEffect[] = [
        { type: 'synchronize-agent-run', run: event.run },
        { type: 'invalidate-agent', chatId: event.chatId },
        // the tab strip shows each chat's own execution state
        { type: 'invalidate-chats' },
      ]
      if (event.run.status !== 'running' && event.run.status !== 'queued') {
        effects.push({
          type: 'invalidate-agent-history',
          chatId: event.chatId,
        })
      }
      return effects
    }
    case 'chats':
      // a queued message moved in another window; nothing else changed
      return [{ type: 'invalidate-chats' }]
    case 'schema-diff':
      return [
        { type: 'invalidate-domain', domainId: event.domainId },
        { type: 'invalidate-project-domains' },
      ]
    case 'datasets':
      return [{ type: 'invalidate-datasets', domainId: event.domainId }]
    case 'install':
      return [{ type: 'put-install-run', run: event.run }]
    case 'repositories':
      return [
        { type: 'invalidate-repositories' },
        ...(event.updated && event.updated.length > 0
          ? [{ type: 'mark-refreshed' as const, domainIds: event.updated }]
          : []),
      ]
    case 'install-output':
      return [{ type: 'put-install-output', root: event.root, lines: event.lines }]
    case 'scenarios':
      return [{ type: 'read-scenarios', domainId: event.domainId, revisions: event.revisions }]
    case 'anatomy-diff':
    case 'comments':
    case 'compile-error':
    case 'resolving':
      return [{ type: 'invalidate-domain', domainId: event.domainId }]
  }
}

/** Mount the single app-level SSE subscription and apply the pure policy above. */
export function useStudioEventSync(): void {
  const queryClient = useQueryClient()
  const invalidateDomain = useInvalidateDomain()
  const setRun = useAgentLive((state) => state.setRun)
  const putEvent = useAgentLive((state) => state.putEvent)
  const putContext = useAgentLive((state) => state.putContext)
  const putDraft = useAgentLive((state) => state.putDraft)

  const onEvent = useCallback(
    (event: StudioEvent) => {
      for (const effect of studioEventEffects(event)) {
        switch (effect.type) {
          case 'invalidate-domain':
            invalidateDomain(effect.domainId)
            break
          case 'invalidate-folder':
            void queryClient.invalidateQueries({ queryKey: qk.folder })
            break
          case 'invalidate-project':
            void queryClient.invalidateQueries({ queryKey: versionsKeys.project })
            break
          case 'reopen':
            startAgainAtProject()
            break
          case 'invalidate-project-domains':
            void queryClient.invalidateQueries({ queryKey: qk.projectDomains })
            break
          case 'invalidate-installs':
            void queryClient.invalidateQueries({ queryKey: qk.installs })
            break
          case 'invalidate-repositories':
            void queryClient.invalidateQueries({ queryKey: qk.repositories })
            break
          case 'mark-refreshed':
            // Live reads the instance: code moving on disk changes nothing it shows
            if (useProjectView.getState().mode === 'build')
              useRefreshed.getState().mark(effect.domainIds)
            break
          case 'put-install-run':
            putInstallRun(queryClient, effect.run)
            break
          case 'put-install-output':
            putInstallOutput(queryClient, effect.root, effect.lines)
            break
          case 'invalidate-agent':
            void queryClient.invalidateQueries({
              queryKey: qk.agent(effect.chatId),
            })
            break
          case 'invalidate-agent-history':
            void queryClient.invalidateQueries({
              queryKey: qk.agentHistory(effect.chatId),
            })
            break
          case 'invalidate-chats':
            void queryClient.invalidateQueries({ queryKey: qk.chats })
            break
          case 'invalidate-datasets':
            void queryClient.invalidateQueries({ queryKey: qk.datasets(effect.domainId) })
            break
          case 'read-scenarios':
            scenariosWritten(queryClient, effect.domainId, effect.revisions)
            break
          case 'put-agent-event':
            putEvent(effect.chatId, effect.runId, effect.event)
            break
          case 'put-agent-draft':
            putDraft(effect.chatId, effect.runId, effect.id, effect.offset, effect.text)
            break
          case 'put-agent-context':
            putContext(effect.chatId, effect.runId, effect.context)
            break
          case 'synchronize-agent-run':
            setRun(effect.run)
            break
        }
      }
    },
    [invalidateDomain, putContext, putDraft, putEvent, queryClient, setRun],
  )

  useEventStream(onEvent)
}
