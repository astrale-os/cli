import type { StudioSettings } from '@shared/contracts/runtime'

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@radix-ui/react-collapsible'
import { AGENT_ACCESS_LEVELS, type HarnessStatus } from '@shared/contracts/agent'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ChevronRight } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { EnvEditor } from '@/components/env-editor'
import { TOUR_STEPS } from '@/components/tour'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { UnreadableState } from '@/components/unreadable-state'
import { api, qk, refusalOf, unreadableOf } from '@/lib/api'
import { useHarness, useSettings, useWorkspace } from '@/lib/hooks'
import { useUI } from '@/lib/store'

import { AgentDetails, AgentSettings, resolveAgentAccess } from './agent'
import { AppearanceSettings } from './appearance'
import { SettingRow, SettingsHeading } from './controls'
import { generalSettingsPatch, SettingsFields } from './fields'
import { HarnessGatewaySettings } from './gateway'

interface SettingsSaveInput {
  settings: StudioSettings
  harness?: HarnessStatus
  values: Record<string, string>
}

/**
 * The studio's settings. `StudioSettings` is one file for the whole machine — how hard
 * the agent thinks, which model it opens on, how long extraction may take — so none of it
 * moves when you change the domain you work in.
 *
 * The environment editor still belongs to one domain, so it carries its own explicit picker.
 */
export function SettingsDialog() {
  const open = useUI((state) => state.settingsOpen)
  const setOpen = useUI((state) => state.setSettingsOpen)
  const selectionDomainId = useUI((state) => state.selectionDomainId)
  const { data: settings, error: settingsError, refetch: rereadSettings } = useSettings()
  // the settings file, when it is not read whole: said at the top, and no save goes over it
  const unreadable = unreadableOf(settingsError)
  const { data: domains = [] } = useWorkspace()
  const { data: harness } = useHarness(open)
  const queryClient = useQueryClient()
  const [values, setValues] = useState<Record<string, string>>({})
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [envDomainId, setEnvDomainId] = useState<string>()
  const detailsStartRef = useRef<HTMLDivElement>(null)

  const changeOpen = (nextOpen: boolean) => {
    if (!nextOpen) setDetailsOpen(false)
    setOpen(nextOpen)
  }

  useEffect(() => {
    if (!settings) return
    setValues(
      Object.fromEntries(
        Object.entries(settings)
          .filter(([, value]) => typeof value !== 'object')
          .map(([key, value]) => [key, String(value)]),
      ),
    )
  }, [settings])

  useEffect(() => {
    if (!open) return
    const valid = new Set(domains.map((domain) => domain.id))
    if (envDomainId && valid.has(envDomainId)) return
    setEnvDomainId(
      selectionDomainId && valid.has(selectionDomainId) ? selectionDomainId : domains[0]?.id,
    )
  }, [domains, envDomainId, open, selectionDomainId])

  useLayoutEffect(() => {
    if (detailsOpen) detailsStartRef.current?.scrollIntoView({ block: 'start' })
  }, [detailsOpen])

  // The rows above Details save as they change; only the fields under it wait for Save.
  const saved = new Map<string, unknown>(settings ? Object.entries(settings) : [])
  const edited =
    settings !== undefined &&
    Object.entries(values).some(
      ([key, value]) => typeof saved.get(key) !== 'object' && String(saved.get(key)) !== value,
    )
  const saving = detailsOpen || edited

  const save = useMutation({
    mutationFn: async (input: SettingsSaveInput) => {
      const patch = generalSettingsPatch(input.values, input.settings)
      const accessLevels = input.harness?.capabilities.accessLevels ?? AGENT_ACCESS_LEVELS
      const access = resolveAgentAccess(input.values.agentAccess, accessLevels)
      if (access) patch.agentAccess = access
      return api.updateSettings(patch)
    },
    // Every domain composes its anatomy through `integrationsDir` and runs its agent on
    // these values, so a save is news to all of them — the key prefixes below drop the
    // per-domain caches wholesale rather than naming the domain that happened to be open.
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: qk.settings })
      queryClient.invalidateQueries({ queryKey: ['anatomy'] })
      queryClient.invalidateQueries({ queryKey: ['agent'] })
      queryClient.invalidateQueries({ queryKey: ['loadout'] })
      toast.success('Settings saved')
      changeOpen(false)
    },
    onError: (error) => toast.error(refusalOf(error)),
  })

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent className="w-[calc(100%-2rem)] max-w-xl">
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription className="sr-only">
            Appearance, agents and help; advanced settings under Details.
          </DialogDescription>
        </DialogHeader>
        <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen} className="contents">
          <div className="-mx-1 max-h-[60vh] space-y-5 overflow-y-auto px-1">
            {unreadable && (
              <UnreadableState
                file={unreadable}
                what="The settings"
                onRetry={() => void rereadSettings()}
              />
            )}
            <AppearanceSettings />
            <AgentSettings harness={harness} />
            <HelpSettings />
            <CollapsibleContent
              forceMount
              className="overflow-hidden data-[state=open]:animate-in data-[state=closed]:hidden"
            >
              <div ref={detailsStartRef} className="space-y-5 border-t border-border/70 pt-5">
                <p className="px-1 text-[12px] text-muted-foreground">
                  For every Project on this machine, saved under ~/.astrale/studio.
                </p>
                <SettingsFields
                  values={values}
                  onChange={(key, value) => setValues((current) => ({ ...current, [key]: value }))}
                />
                <div className="space-y-2">
                  <label className="flex items-center gap-3 px-1 text-[12px] text-muted-foreground">
                    <span>Environment domain</span>
                    <select
                      value={envDomainId ?? ''}
                      onChange={(event) => setEnvDomainId(event.target.value || undefined)}
                      className="ml-auto max-w-64 rounded-md border bg-card px-2 py-1 text-[12px] text-foreground outline-none focus:border-primary"
                    >
                      {domains.map((domain) => (
                        <option key={domain.id} value={domain.id}>
                          {domain.origin}
                        </option>
                      ))}
                    </select>
                  </label>
                  {envDomainId && <EnvEditor domainId={envDomainId} />}
                </div>
                <HarnessGatewaySettings harness={harness} />
                <AgentDetails
                  settings={settings}
                  harness={harness}
                  values={values}
                  setValues={setValues}
                />
              </div>
            </CollapsibleContent>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="group/details inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[12px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronRight className="h-3.5 w-3.5 transition-transform group-data-[state=open]/details:rotate-90" />
                Details
              </button>
            </CollapsibleTrigger>
            {saving && (
              <div className="ml-auto flex items-center gap-2">
                <Button size="sm" variant="ghost" onClick={() => changeOpen(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  disabled={!settings || save.isPending}
                  onClick={() =>
                    save.mutate({
                      settings: settings!,
                      harness,
                      values: { ...values },
                    })
                  }
                >
                  Save
                </Button>
              </div>
            )}
          </div>
        </Collapsible>
      </DialogContent>
    </Dialog>
  )
}

/** The way back to the onboarding tour — the only way in, since it never starts itself. */
function HelpSettings() {
  const setSettingsOpen = useUI((state) => state.setSettingsOpen)
  const setTourOpen = useUI((state) => state.setTourOpen)
  return (
    <div>
      <SettingsHeading>Help</SettingsHeading>
      <div className="divide-y rounded-lg border bg-card">
        <SettingRow
          label="Studio tour"
          description={`${TOUR_STEPS.length} short steps through the Studio and Astrale's building blocks.`}
        >
          <Button
            variant="outline"
            size="sm"
            className="w-52"
            onClick={() => {
              setSettingsOpen(false)
              setTourOpen(true)
            }}
          >
            Start tour
          </Button>
        </SettingRow>
      </div>
    </div>
  )
}
