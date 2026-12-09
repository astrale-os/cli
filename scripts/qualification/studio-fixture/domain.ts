import { defineDomain } from '@astrale-os/sdk/domain'

import { runtime } from './runtime.js'
import { Schema } from './schema/index.js'

export const domain = defineDomain({ schema: Schema, runtime })

export default domain
