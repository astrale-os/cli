import { classIcon, defineSchema, nodeClass, valueSchema } from '@astrale-os/sdk/schema'

const text = valueSchema<string>()({ type: 'string' })

const Note = nodeClass({
  policies: { read: true },
  icon: classIcon.neutral,
  description: 'A note.',
  properties: { text },
})

export const Schema = defineSchema('notes.cli-studio-fixture.astrale.ai', {
  name: 'Notes',
  classes: { Note },
})

export type Schema = typeof Schema
