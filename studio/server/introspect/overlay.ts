/**
 * Source-only metadata that the admitted DSL Schema cannot carry: what the Domain's code does, as
 * the SDK reads it (`./behavior`), quoted from its sources, where each Schema member is written,
 * the environment its Runtime declares (`./environment`), and what its release requires
 * (`./requirements`).
 */
import type { SchemaIR, SchemaOverlay } from '../../shared/contracts/schema'

import { analyzeProjectConfig } from '../domain/registry'
import { behaviorOverlay, NO_BEHAVIOR } from './behavior/overlay'
import { sourceQuotes } from './behavior/quotes'
import { projectBehavior } from './behavior/read'
import { declaredEnvironment } from './environment'
import { declaredRequirements, requirementSchemasOf } from './requirements'
import { buildSourceSpans } from './spans'
import { newProject } from './syntax'

interface OverlayArgs {
  ir: SchemaIR | null
  domainRoot: string
  schemaDir: string
  /** the canonical root the Schema read returned; without it, the code is not read */
  schemaRoot?: unknown
  /** its dependency Schemas */
  closure?: readonly unknown[] | null
}

export function buildOverlay({
  ir,
  domainRoot,
  schemaDir,
  schemaRoot,
  closure,
}: OverlayArgs): SchemaOverlay {
  // ONE ts-morph project for the quotes and the spans: both read the Domain's own files
  const project = newProject()
  const { runtime, domainFile } = analyzeProjectConfig(domainRoot)
  const behaviorData =
    ir && schemaRoot !== undefined
      ? projectBehavior({
          projectDir: domainRoot,
          runtime,
          root: schemaRoot,
          closure,
        })
      : null
  return {
    ...(behaviorData && ir
      ? behaviorOverlay(behaviorData, {
          origin: ir.domain,
          ir,
          quotes: sourceQuotes(domainRoot, project),
        })
      : NO_BEHAVIOR),
    sourceSpans: buildSourceSpans({ ir, domainRoot, schemaDir, project }),
    environment: declaredEnvironment(project, domainRoot, runtime),
    ...(ir
      ? {
          requirements: declaredRequirements(
            project,
            domainFile,
            requirementSchemasOf(ir.domain, schemaRoot, closure ?? []),
          ),
        }
      : {}),
  }
}
