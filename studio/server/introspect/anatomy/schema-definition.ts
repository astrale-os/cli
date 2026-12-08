import { join } from 'node:path'
import { Node, type SourceFile, SyntaxKind } from 'ts-morph'

import { newProject, tryAddFile } from '../syntax'
import { listSourceFiles, literalString } from './source'

// Canonical schema source discovery.

interface SchemaDefinitionLocation {
  origin: string
  file: string
  line: number
}

/** Parse every authored module under the schema directory. */
export function schemaProject(root: string, schemaDirName: string): SourceFile[] {
  const project = newProject()
  return listSourceFiles(join(root, schemaDirName))
    .map((file) => tryAddFile(project, file))
    .filter((source) => source !== undefined)
}

export function defineSchemaCalls(source: SourceFile) {
  return source.getDescendantsOfKind(SyntaxKind.CallExpression).filter((call) => {
    const expression = call.getExpression()
    return (
      (Node.isIdentifier(expression) && expression.getText() === 'defineSchema') ||
      (Node.isPropertyAccessExpression(expression) && expression.getName() === 'defineSchema')
    )
  })
}

/**
 * Find the accepted schema without importing it. Current project roots are
 * barrels, so all authored schema modules are inspected and local origin
 * constants such as `defineSchema(ORIGIN, ...)` are resolved.
 */
export function findSchemaDefinition(
  root: string,
  schemaDirName = 'schema',
  schemaSources: readonly SourceFile[] = schemaProject(root, schemaDirName),
): SchemaDefinitionLocation | null {
  for (const source of schemaSources) {
    for (const call of defineSchemaCalls(source)) {
      const origin = literalString(call.getArguments()[0], source)
      if (!origin) continue
      const statement = call.getFirstAncestorByKind(SyntaxKind.VariableStatement)
      return {
        origin,
        file: source.getFilePath(),
        line: statement?.getStartLineNumber() ?? call.getStartLineNumber(),
      }
    }
  }
  return null
}
