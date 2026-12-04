import type { StudioSettings } from '@shared/contracts/runtime'

import {
  parseStudioNumericSetting,
  STUDIO_NUMERIC_LIMITS,
  type NumericStudioSetting,
} from '@shared/settings-values'

import { SettingsHeading, SettingsHint } from './controls'

/** A Details setting: every one is a number of milliseconds within its accepted range. */
interface FieldDef {
  key: NumericStudioSetting
  label: string
  hint: string
  placeholder: string
}

const SECTIONS: { title: string; fields: FieldDef[] }[] = [
  {
    title: 'Performance',
    fields: [
      {
        key: 'introspectTimeoutMs',
        label: 'Schema extraction timeout',
        hint: 'How long the Bun introspector may run before it is killed (ms). Raise for very large domains.',
        placeholder: '60000',
      },
      {
        key: 'instancePollMs',
        label: 'Instance status poll',
        hint: 'How often the deploy / instance status refreshes (ms). Raise to make fewer CLI calls.',
        placeholder: '30000',
      },
      {
        key: 'updatesPollMs',
        label: 'Updates check interval',
        hint: 'How often the studio re-checks for stale schema / available updates (ms).',
        placeholder: '600000',
      },
      {
        key: 'viewProbeTimeoutMs',
        label: 'View URL probe timeout',
        hint: 'How long to wait when resolving a live view URL from the instance (ms).',
        placeholder: '8000',
      },
    ],
  },
]

export function generalSettingsPatch(values: Record<string, string>): Partial<StudioSettings> {
  const patch: Partial<StudioSettings> = {}
  for (const section of SECTIONS)
    for (const field of section.fields) {
      const value = parseStudioNumericSetting(field.key, values[field.key] ?? '')
      if (value === null) {
        const { min, max } = STUDIO_NUMERIC_LIMITS[field.key]
        throw new Error(`${field.label} must be a whole number from ${min} to ${max} ms`)
      }
      patch[field.key] = value
    }
  return patch
}

export function SettingsFields({
  values,
  onChange,
}: {
  values: Record<string, string>
  onChange: (key: keyof StudioSettings, value: string) => void
}) {
  return SECTIONS.map((section) => (
    <div key={section.title}>
      <SettingsHeading>{section.title}</SettingsHeading>
      <div className="divide-y divide-border rounded-lg border bg-card">
        {section.fields.map((field) => {
          const { min, max } = STUDIO_NUMERIC_LIMITS[field.key]
          return (
            <div key={field.key} className="flex items-center gap-3 px-3 py-2">
              <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
                <span className="truncate">{field.label}</span>
                <SettingsHint text={field.hint} />
              </span>
              <input
                type="number"
                min={min}
                max={max}
                step={1}
                value={values[field.key] ?? ''}
                onChange={(event) => onChange(field.key, event.target.value)}
                placeholder={field.placeholder}
                className="w-32 shrink-0 rounded-md border bg-card px-2 py-1 text-right font-mono text-[13px] outline-none focus:border-primary"
              />
            </div>
          )
        })}
      </div>
    </div>
  ))
}
