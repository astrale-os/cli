import { defineSchema, KernelSchema, view } from '@astrale-os/sdk/schema'

import {
  BilledTo,
  Invoice,
  IssuedFrom,
  mayManageInvoice,
  mayReadSubscription,
  PaidOutBy,
  Payment,
  ProcessedBy,
  SettledBy,
  SubscribedTo,
  Subscription,
} from './billing/index.js'
import { PaymentsSchema } from './external.js'
import {
  checkDisputes,
  escalateTicket,
  exportLedger,
  reconcileInvoice,
  syncPayments,
} from './functions/index.js'
import {
  BelongsToTeam,
  Company,
  house,
  opsBot,
  opsBotAtHouse,
  opsBotInPlatform,
  Person,
  platformTeam,
  supportTeam,
  Team,
  WorksAt,
} from './people/index.js'
import {
  mayReadOpportunity,
  Opportunity,
  OpportunityFor,
  OwnedBy,
  Product,
  Quote,
  QuoteLine,
  QuoteOf,
  apiPlan,
  seatPlan,
} from './sales/index.js'
import { Document, Party } from './shared/index.js'
import {
  AboutAccount,
  mayReadTicket,
  Mentions,
  Message,
  MessageOn,
  RaisedBy,
  Ticket,
} from './support/index.js'

export const StudioE2ESchema = defineSchema('crm.studio-demo.astrale.ai', {
  name: 'Test Domain',
  entrypoint: 'overview',
  dependencies: { kernel: KernelSchema, payments: PaymentsSchema },
  classes: {
    Party,
    Document,
    Person,
    Company,
    Team,
    WorksAt,
    BelongsToTeam,
    Opportunity,
    Quote,
    Product,
    OpportunityFor,
    OwnedBy,
    QuoteOf,
    QuoteLine,
    Invoice,
    Payment,
    Subscription,
    BilledTo,
    IssuedFrom,
    SettledBy,
    SubscribedTo,
    ProcessedBy,
    PaidOutBy,
    Ticket,
    Message,
    RaisedBy,
    AboutAccount,
    MessageOn,
    Mentions,
  },
  functions: { reconcileInvoice, escalateTicket, exportLedger, syncPayments, checkDisputes },
  views: {
    overview: view({
      description: 'CRM overview.',
    }),
  },
  policies: { mayManageInvoice, mayReadOpportunity, mayReadSubscription, mayReadTicket },
  core: {
    nodes: {
      platform: platformTeam,
      support: supportTeam,
      'ops-bot': opsBot,
      house,
      'crm-seat': seatPlan,
      'api-access': apiPlan,
    },
    edges: [opsBotInPlatform, opsBotAtHouse],
  },
})

export type StudioE2ESchema = typeof StudioE2ESchema
