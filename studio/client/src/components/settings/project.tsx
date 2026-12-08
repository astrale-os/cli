import { Switch } from '@astrale-os/ui/switch'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { api, qk, refusalOf } from '@/lib/api'
import { useFolder } from '@/lib/hooks'
import { useRepositories } from '@/lib/repositories'

import { SettingRow, SettingsHeading } from './controls'

/**
 * The open Project's own settings, kept on this machine for that Project alone: none of them is
 * written into its repositories.
 */
export function ProjectSettings() {
  const { data: folder } = useFolder()
  const open = Boolean(folder?.root)
  const { data } = useRepositories(open)
  const queryClient = useQueryClient()
  const keep = useMutation({
    mutationFn: api.keepUpToDate,
    onSuccess: (standing) => queryClient.setQueryData(qk.repositories, standing),
    onError: (error) => toast.error(refusalOf(error)),
  })
  if (!open) return null
  const checked = keep.isPending ? keep.variables : (data?.keepUpToDate ?? true)
  return (
    <div data-testid="project-settings">
      <SettingsHeading>Project</SettingsHeading>
      <div className="divide-y rounded-lg border bg-card">
        <SettingRow
          label="Keep up to date"
          description="This Project’s repositories, with their main branch"
        >
          <Switch
            aria-label="Keep up to date"
            data-testid="keep-up-to-date"
            checked={checked}
            disabled={!data || keep.isPending}
            onCheckedChange={(value) => keep.mutate(value)}
          />
        </SettingRow>
      </div>
    </div>
  )
}
