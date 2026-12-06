/**
 * A trigger as the Inspector reads it: the same under every lens. Its title says when it fires, in
 * a few words; its facts say what it starts, its cron text and zone, the input every run records,
 * and how it runs late or alongside the last run, where its contract says so.
 */
import type { StudioSchemaBundle } from '@shared/contracts/schema'

import type { TriggerLine } from './behavior'
import type { InspectorTarget } from './target'

import { GLYPHS } from '../canvas/glyphs'
import { TONE_COLOR } from '../canvas/tones'
import { TRIGGER_GLYPH, TRIGGER_KIND_WORDS, triggerWords } from '../schema/triggers'
import { callableLinkOf } from './behavior'
import { CallableName, Fact, Link, Page, Title } from './parts'

/** A trigger's name, as a function's page lists it: its pictogram in the trigger hue, a link. */
export function TriggerName({ trigger, domainId }: { trigger: TriggerLine; domainId: string }) {
  const Glyph = GLYPHS[TRIGGER_GLYPH[trigger.kind]]
  return (
    <span className="block whitespace-nowrap" data-trigger-name={trigger.sentence}>
      <Glyph
        aria-label={TRIGGER_KIND_WORDS[trigger.kind]}
        role="img"
        strokeWidth={2.5}
        className="mr-[0.3em] inline-block h-[1em] w-[1em] align-[-0.15em]"
        style={{ color: TONE_COLOR.trigger }}
      />
      <Link
        target={trigger.target}
        domainId={domainId}
        title={`${trigger.cron} · ${trigger.timezone}`}
      >
        {trigger.sentence}
      </Link>
    </span>
  )
}

/** The default name of a callable's only schedule: said by nothing. */
const DEFAULT_NAME = 'default'

export function TriggerPage({
  bundle,
  target,
}: {
  bundle: StudioSchemaBundle
  target: Extract<InspectorTarget, { kind: 'trigger' }>
}) {
  const { trigger, key } = target
  const { sentence, cron, timezone } = triggerWords(trigger)
  const Glyph = GLYPHS[TRIGGER_GLYPH[trigger.kind]]
  const starts = callableLinkOf(bundle, key)
  return (
    <Page
      domainId={bundle.domainId}
      data-comment-outline-inset=""
      data-inspector-trigger={target.id}
      data-anchor-ref={target.id}
      data-anchor-excerpt={sentence}
      data-commentable=""
    >
      <Title
        kicker={[
          TRIGGER_KIND_WORDS[trigger.kind],
          trigger.name === DEFAULT_NAME ? undefined : trigger.name,
        ]
          .filter((each) => each !== undefined)
          .join(' · ')}
        name={sentence}
        icon={<Glyph strokeWidth={2.5} style={{ color: TONE_COLOR.trigger }} />}
        domainId={bundle.domainId}
        anchor={target.id}
      />
      <div className="space-y-1.5" data-trigger-facts="">
        <Fact label="Starts">
          <CallableName
            target={starts.target}
            name={key}
            glyph={starts.kind ?? 'function'}
            domainId={bundle.domainId}
          />
        </Fact>
        <Fact label="Cron">
          <span data-trigger-cron="" className="font-mono">
            {cron}
          </span>
        </Fact>
        <Fact label="Time zone">
          <span data-trigger-timezone="">{timezone}</span>
        </Fact>
        {trigger.input !== undefined && (
          <Fact label="Input">
            <code
              data-trigger-input=""
              className="block whitespace-pre-wrap font-mono text-label [overflow-wrap:anywhere]"
            >
              {JSON.stringify(trigger.input, null, 2)}
            </code>
          </Fact>
        )}
        {trigger.overlap === 'allow' && (
          <Fact label="Overlap">
            <span data-trigger-overlap="">Allowed</span>
          </Fact>
        )}
        {trigger.maxDelay !== undefined && (
          <Fact label="Late by">
            <span data-trigger-max-delay="">at most {durationWords(trigger.maxDelay)}</span>
          </Fact>
        )}
      </div>
    </Page>
  )
}

/** Whole seconds, in the largest unit that says them whole: `90 s`, `10 min`, `2 h`, `1 d`. */
export function durationWords(seconds: number): string {
  for (const [size, unit] of [
    [86_400, 'd'],
    [3_600, 'h'],
    [60, 'min'],
  ] as const) {
    if (seconds >= size && seconds % size === 0) return `${seconds / size} ${unit}`
  }
  return `${seconds} s`
}
