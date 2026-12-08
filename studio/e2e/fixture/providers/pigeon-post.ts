import { defineProvider } from '@astrale-os/sdk/integration'

import { Mail } from '../integrations/mail.js'

/** Pigeon Post's mark: a white envelope on its sky-blue tile, in colours of its own. */
const PIGEON_POST_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#0EA5E9"/><path d="M5 8.5A1.5 1.5 0 0 1 6.5 7h11A1.5 1.5 0 0 1 19 8.5v7a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 15.5z" fill="#fff"/><path d="m5.75 8.25 6.25 4.75 6.25-4.75" fill="none" stroke="#0EA5E9" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'

/** Pigeon Post, the fictional mail service the demo announces each reconciled Invoice by. */
export const PigeonPost = defineProvider(Mail, {
  id: 'pigeon-post',
  name: 'Pigeon Post',
  icon: PIGEON_POST_ICON,
})

/** It sends nothing: the fixture is read, never deployed. */
export const pigeonPost = defineProvider(PigeonPost, { send: async () => {} })
