import { core, edgeClass, nodeClass, policy } from '@astrale-os/sdk/schema'

import { icons } from '../icons.js'
import { Company, Person } from '../people/index.js'
import { Document } from '../shared/index.js'
import { number, string } from '../values.js'

/** Only who owns an opportunity reads it. */
export const mayReadOpportunity = policy({
  description: 'The caller owns this opportunity.',
  match: ({ edge, subject, object }) =>
    edge({ source: object, class: () => OwnedBy, target: subject }),
})

export const Opportunity = nodeClass({
  policies: { read: () => mayReadOpportunity, traverse: () => mayReadOpportunity },
  description: 'A potential deal in the sales pipeline.',
  icon: icons.opportunity,
  properties: { name: string, stage: string, amount: number },
})

export const Quote = nodeClass({
  policies: { read: true },
  description: 'A priced proposal sent to a customer.',
  icon: icons.document,
  extends: [Document],
  properties: { total: number },
})

export const Product = nodeClass({
  policies: { read: true },
  description: 'Something the business sells.',
  icon: icons.product,
  properties: { sku: string, label: string, unitPrice: number },
})

export const OpportunityFor = edgeClass.directed({
  policies: { read: true },
  description: 'Links an opportunity to its customer account.',
  source: { as: 'opportunity', accepts: [Opportunity], outgoing: '1' },
  target: { as: 'account', accepts: [Company], incoming: '0..*' },
})

export const OwnedBy = edgeClass.directed({
  policies: { read: true },
  description: 'Assigns sales ownership.',
  source: { as: 'opportunity', accepts: [Opportunity], outgoing: '1' },
  target: { as: 'owner', accepts: [Person], incoming: '0..*' },
})

export const QuoteOf = edgeClass.directed({
  policies: { read: true },
  source: { as: 'quote', accepts: [Quote], outgoing: '1' },
  target: { as: 'opportunity', accepts: [Opportunity], incoming: '0..*' },
})

export const QuoteLine = edgeClass.directed({
  policies: { read: true },
  description: 'A product and quantity included in a quote.',
  properties: { quantity: number },
  source: { as: 'quote', accepts: [Quote], outgoing: '0..*' },
  target: { as: 'product', accepts: [Product], incoming: '0..*' },
})

export const seatPlan = core.node(Product, { sku: 'CRM-SEAT', label: 'CRM seat', unitPrice: 29 })
export const apiPlan = core.node(Product, { sku: 'CRM-API', label: 'API access', unitPrice: 99 })
export const analyticsPlan = core.node(Product, {
  sku: 'CRM-ANALYTICS',
  label: 'Analytics',
  unitPrice: 49,
})
export const workflowPlan = core.node(Product, {
  sku: 'CRM-FLOW',
  label: 'Workflows',
  unitPrice: 39,
})
export const storagePlan = core.node(Product, {
  sku: 'CRM-STORAGE',
  label: 'Extra storage',
  unitPrice: 9,
})
export const supportPlan = core.node(Product, {
  sku: 'CRM-SUPPORT',
  label: 'Priority support',
  unitPrice: 149,
})
export const ssoPlan = core.node(Product, {
  sku: 'CRM-SSO',
  label: 'Single sign-on',
  unitPrice: 19,
})
export const auditPlan = core.node(Product, { sku: 'CRM-AUDIT', label: 'Audit log', unitPrice: 25 })
export const sandboxPlan = core.node(Product, {
  sku: 'CRM-SANDBOX',
  label: 'Sandbox',
  unitPrice: 15,
})
export const onboardingPlan = core.node(Product, {
  sku: 'CRM-ONBOARD',
  label: 'Onboarding',
  unitPrice: 499,
})
