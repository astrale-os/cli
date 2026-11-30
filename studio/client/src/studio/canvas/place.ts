/**
 * Where every box of an Arrangement goes: the one way in to the layouts.
 *
 * - A Scene whose links lead nowhere (`flow: 'none'`) is a network: laid out by what is linked to
 *   what (`network.ts`).
 * - Any other is led by its links, in layers, in its columns, or one Domain's area at a time
 *   (`layout.ts`).
 */

import type { Arrangement } from '../scene/arrange'
import type { Detail, TextMeasure } from './metrics'

import {
  boxModels,
  type LabelSize,
  layoutArrangement,
  type LayoutEngine,
  type Placement,
} from './layout'
import { isNetwork, networkPlacement } from './network'

export async function placeArrangement(
  arrangement: Arrangement,
  detail: Detail,
  measure: TextMeasure,
  engine: LayoutEngine,
  /** each line's name, as it takes room: a loop's beside its box, any other's along its line */
  labels?: ReadonlyMap<string, LabelSize>,
): Promise<Placement> {
  if (!isNetwork(arrangement) || arrangement.boxes.length === 0)
    return layoutArrangement(arrangement, detail, measure, engine, labels)
  try {
    const models = boxModels(arrangement, detail, measure)
    const compact = detail === 'compact' ? models : boxModels(arrangement, 'compact', measure)
    return await networkPlacement(arrangement, models, compact, detail, engine, labels)
  } catch {
    // The layered layout always answers, by its own fallback at worst.
    return layoutArrangement(arrangement, detail, measure, engine, labels)
  }
}
