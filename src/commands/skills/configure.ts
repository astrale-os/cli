import type { CommandDefinition } from '../../program/index'

import { AstraleError } from '../../errors'
import {
  astraleSkillAgents,
  checkAstraleSkills,
  clearSkillOnboardingState,
  offerAstraleSkillInstallation,
  SKILL_CONFIGURE_COMMAND,
  syncAstraleSkills,
  type AstraleSkillAgentStatus,
  type SkillApplyResult,
  type SkillCheckResult,
  type SkillOnboardingSource,
  type SkillOnboardingState,
} from '../../lib/skills'
import { canPrompt } from '../../lib/terminal/interactive'
import { log } from '../../lib/terminal/log'
import {
  isMachine,
  output,
  RAW_OUTPUT_OPTIONS,
  type RawOutputOpts,
} from '../../lib/terminal/output'
import { promptMultiSelect } from '../../lib/terminal/prompt'

export type ConfigureOpts = RawOutputOpts & {
  agent?: string[]
  yes?: boolean
  source?: SkillOnboardingSource
  /** Internal override used by parent commands that have their own machine-mode flags. */
  interactive?: boolean
}

export type SkillConfigureOutcome =
  | { status: 'applied'; result: SkillApplyResult; agents: string[] }
  | { status: 'declined'; state: SkillOnboardingState }
  | { status: 'cancelled' | 'not-due' | 'not-interactive' | 'suppressed' }

/** The agents to offer; until one is configured, those found on this computer are checked. */
export function agentChoices(agents: readonly AstraleSkillAgentStatus[]) {
  const first = !agents.some((agent) => agent.configured)
  return [...agents]
    .sort(
      (left, right) =>
        Number(right.configured || right.detected) - Number(left.configured || left.detected) ||
        left.displayName.localeCompare(right.displayName),
    )
    .map((agent) => ({
      name: `${agent.displayName}${agent.configured ? ' (configured)' : agent.detected ? ' (detected)' : ''}`,
      value: agent.name,
      checked: agent.configured || (first && agent.detected),
      description: agent.globalSkillsDir,
    }))
}

/** The shared terminal rule, plus this command's own two opt-outs. */
function mayChooseAgents(opts: ConfigureOpts): boolean {
  return opts.interactive !== false && !opts.yes && canPrompt()
}

export async function chooseAstraleSkillAgents(
  opts: ConfigureOpts = {},
): Promise<string[] | undefined> {
  const agents = await astraleSkillAgents()
  if (opts.agent) return opts.agent
  const configured = agents.filter((agent) => agent.configured).map((agent) => agent.name)
  if (!mayChooseAgents(opts)) {
    return configured.length > 0
      ? configured
      : agents.filter((agent) => agent.detected).map((agent) => agent.name)
  }
  return promptMultiSelect('Install Astrale skills for which global agents?', agentChoices(agents))
}

export async function configureAstraleSkills(
  opts: ConfigureOpts = {},
): Promise<SkillConfigureOutcome> {
  if (opts.source) {
    const skills = await checkAstraleSkills()
    if (skills.installed === undefined) {
      throw new AstraleError(
        'SKILL_UPDATE_FAILED',
        `Astrale skills could not be inspected${skills.error ? `: ${skills.error}` : ''}`,
      )
    }
    if (!skills.installed) {
      const offer = opts.yes
        ? ({ status: 'accepted' } as const)
        : await offerAstraleSkillInstallation(opts.source, { interactive: mayChooseAgents(opts) })
      if (offer.status !== 'accepted') return offer
    } else {
      const agents = (await astraleSkillAgents())
        .filter((agent) => agent.configured)
        .map((agent) => agent.name)
      const result = await syncAstraleSkills()
      await clearSkillOnboardingState()
      return { status: 'applied', result, agents }
    }
  }

  const agents = await chooseAstraleSkillAgents(opts)
  if (agents === undefined) return { status: 'cancelled' }
  const result = await syncAstraleSkills({ agents, replaceAgentSelection: true })
  await clearSkillOnboardingState()
  return { status: 'applied', result, agents }
}

export const SKILL_APPLY_MESSAGES: Record<SkillApplyResult['status'], string> = {
  unchanged: 'Astrale skills already up to date',
  installed: 'Astrale skills installed globally',
  updated: 'Astrale skills updated globally',
  repaired: 'Astrale skills repaired globally',
}

export function logSkillCheck(skills: SkillCheckResult): void {
  if (skills.status === 'current') log.success('Astrale skills are up to date')
  else if (skills.status === 'update-available')
    log.info('Astrale skills are not installed or need an update')
  else if (skills.status === 'repair-needed') log.warn('Astrale skills need repair')
  else if (skills.status === 'unavailable') {
    log.warn(`Astrale skills could not be checked${skills.error ? `: ${skills.error}` : ''}`)
  }
}

export function renderSkillConfigureOutcome(outcome: SkillConfigureOutcome): void {
  if (outcome.status === 'declined' || outcome.status === 'not-interactive') {
    log.dim(`  You can install them later with: ${SKILL_CONFIGURE_COMMAND}`)
    return
  }
  if (outcome.status !== 'applied') return
  log.success(SKILL_APPLY_MESSAGES[outcome.result.status])
  if (outcome.agents.length === 0) log.dim('  canonical only: ~/.agents/skills')
  else log.dim(`  agents: ${outcome.agents.join(', ')}`)
}

export default {
  name: 'configure',
  description: 'Choose the global agents that receive Astrale skill links',
  options: [
    { flags: '--agent <name...>', description: 'Select agents explicitly (repeat or list names)' },
    { flags: '--yes', description: 'Use detected/already-configured agents without prompting' },
    {
      flags: '--source <source>',
      description: 'Onboarding trigger',
      choices: ['install', 'reminder', 'update'],
      hidden: true,
    },
    ...RAW_OUTPUT_OPTIONS,
  ],
  action: async (opts: ConfigureOpts) => {
    const outcome = await configureAstraleSkills(opts)
    if (isMachine(opts)) {
      output(
        outcome.status === 'applied'
          ? { ...outcome.result, agents: outcome.agents, scope: 'global' }
          : { status: outcome.status, scope: 'global' },
        opts,
      )
      return
    }
    renderSkillConfigureOutcome(outcome)
  },
} satisfies CommandDefinition
