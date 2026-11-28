import { describe, expect, test } from 'bun:test'

import {
  bundle,
  classRef,
  edgeClass,
  importClass,
  nodeClass,
} from '../../schema-studio/__tests__/fixture'
import { OPTION_GLYPHS } from '../canvas/glyphs'
import { LENSES, optionsOf, sceneOf } from './index'
import { inHomeArea, NO_COMPOSITION, type StructureComposition } from './structure'

describe('lens options', () => {
  test('no two toggles of one lens look alike', () => {
    for (const lens of LENSES) {
      const pictures = lens.options.map((option) => OPTION_GLYPHS[option.icon])
      expect(pictures.every(Boolean)).toBe(true)
      expect(new Set(pictures).size).toBe(pictures.length)
    }
  })
})

describe('the Scene of a lens', () => {
  const PEER = 'peer.example.dev'
  const open = () => {
    const value = bundle({
      Member: nodeClass('Member'),
      member_files: edgeClass('member_files', [
        { name: 'member', types: ['Member'], refs: [classRef('local.example.dev', 'Member')] },
        { name: 'ticket', types: ['Ticket'], refs: [classRef(PEER, 'Ticket')] },
      ]),
    })
    importClass(value, classRef(PEER, 'Ticket'), nodeClass('Ticket', { origin: PEER }))
    return value
  }
  const peer = bundle({ Ticket: nodeClass('Ticket', { origin: PEER }) }, { domainId: 'peer' })
  peer.ir!.domain = PEER
  const composition: StructureComposition = {
    shares: { [PEER]: 'whole' },
    whole: [{ bundle: peer, label: 'Peer' }],
  }

  test('only Structure draws other Domains: every other lens reads the open Domain alone', () => {
    for (const lens of LENSES) {
      if (!lens.project) continue
      const options = optionsOf(lens, undefined)
      const alone = sceneOf(lens, open(), options)
      // a lens that draws something frames it as the open Domain; a Domain it reaches into is a
      // quiet area of its own beside it, never one drawn whole
      if (alone!.nodes.length > 0) {
        const [home, ...others] = alone!.areas!
        expect([home!.origin, home!.home]).toEqual([open().ir!.domain, true])
        expect(others.every((area) => area.reached === true)).toBe(true)
        const framed = new Set(alone!.areas!.map((area) => area.id))
        expect(alone?.nodes.every((node) => framed.has(node.area!))).toBe(true)
      } else expect(alone?.areas).toBeUndefined()
      expect(alone).toEqual(inHomeArea(lens.project(open(), options)!, open()))
      expect(sceneOf(lens, open(), options, undefined, undefined, NO_COMPOSITION)).toEqual(alone)
      const composed = sceneOf(lens, open(), options, undefined, undefined, composition)
      if (lens.id === 'structure')
        expect(composed?.areas?.filter((area) => !area.reached)).toHaveLength(2)
      else expect(composed).toEqual(alone)
    }
  })

  test('a Class that is or extends Kernel Identity keeps its icon and wears the identity’s emblem beside it', () => {
    const KERNEL = 'kernel.astrale.ai'
    const identity = classRef(KERNEL, 'Identity')
    const value = bundle({
      Agent: nodeClass('Agent', { extendsRefs: [identity] }),
      Lead: nodeClass('Lead', { extendsRefs: [classRef('local.example.dev', 'Agent')] }),
      Desk: nodeClass('Desk'),
      Robot: nodeClass('Robot', { extendsRefs: [identity], icon: '<svg/>' }),
    })
    importClass(value, identity, nodeClass('Identity', { origin: KERNEL, ref: identity }))
    // the lenses that draw every Class of the open Domain
    for (const lens of LENSES.filter((each) => each.id === 'structure' || each.id === 'rules')) {
      const scene = sceneOf(lens, value, optionsOf(lens, undefined))!
      const card = (name: string) => scene.nodes.find((node) => node.id === `class.${name}`)!
      const worn = (name: string) => [card(name).icon, card(name).emblem?.glyph]
      expect([lens.id, worn('Agent'), worn('Lead'), worn('Desk'), worn('Robot')]).toEqual([
        lens.id,
        [{ glyph: 'class' }, 'identity'],
        [{ glyph: 'class' }, 'identity'],
        [{ glyph: 'class' }, undefined],
        [{ svg: '<svg/>', glyph: 'class' }, 'identity'],
      ])
    }
  })
})
