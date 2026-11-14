/** Test-only schemas for the documented samples; these are not runtime plugins. */
import { type BindEnvironment, createRegistry, type PluginSchemas } from './bind/registry'

export const samplePlugins: PluginSchemas[] = [
  {
    id: 'vn',
    version: '1.0.0',
    commands: {
      say: {
        foreground: true,
        args: {
          text: { type: 'text', positional: 0, required: true },
          speaker: { type: 'character' },
          attrs: { type: 'attrs' },
          motions: { type: 'list', of: { type: 'motion' } },
          name: { type: 'text' },
        },
      },
      choice: {
        foreground: true,
        flow: 'select',
        args: { timeout: { type: 'duration' }, style: { type: 'enum', values: ['rebuttal'] } },
        body: 'clauses',
        items: { label: 'text', modifiers: ['if', 'once'] },
        events: { timeout: {} },
      },
      input: {
        foreground: true,
        args: {
          variable: { type: 'string', positional: 0, required: true },
          prompt: { type: 'text' },
          default: { type: 'text' },
        },
      },
      nvl: { flow: 'body', body: 'script' },
      title: { args: { text: { type: 'text', positional: 0, required: true } } },
    },
  },
  {
    id: 'stage',
    version: '1.0.0',
    commands: {
      scene: {
        args: {
          background: { type: 'asset', kind: 'image', positional: 0, required: true },
          transition: { type: 'transition', preposition: 'with' },
        },
      },
      show: {
        args: {
          character: { type: 'character', positional: 0, required: true },
          position: { type: 'enum', values: ['left', 'center', 'right'], preposition: 'at' },
          transition: { type: 'transition', preposition: 'with' },
        },
      },
      hide: {
        args: {
          character: { type: 'character', positional: 0, required: true },
          transition: { type: 'transition', preposition: 'with' },
        },
      },
      shake: {
        inline: true,
        args: {
          target: { type: 'string', positional: 0, required: true },
          strong: { type: 'bool', flag: true },
        },
      },
      flash: {
        inline: true,
        args: {
          color: { type: 'any', positional: 0, required: true },
          duration: { type: 'duration', positional: 1, required: true },
        },
      },
      weather: {
        args: {
          weather: {
            type: 'enum',
            values: ['rain', 'snow', 'clear'],
            positional: 0,
            required: true,
          },
          fade_in: { type: 'duration' },
        },
      },
    },
    motions: [
      'jump',
      'bounce',
      'wave',
      'shake',
      'shiver',
      'nod',
      'tilt',
      'point',
      'sigh',
      'twitch',
    ],
    transitions: ['fade', 'dissolve'],
  },
  {
    id: 'audio',
    version: '1.0.0',
    commands: {
      music: {
        args: {
          asset: { type: 'asset', kind: 'audio', positional: 0, required: true },
          loop: { type: 'bool', flag: true },
          fade_in: { type: 'duration' },
          fade: { type: 'duration' },
        },
      },
      sfx: {
        inline: true,
        args: { asset: { type: 'asset', kind: 'audio', positional: 0, required: true } },
      },
    },
  },
  {
    id: 'room',
    version: '1.0.0',
    commands: {
      room: {
        flow: 'resolve',
        args: {
          name: { type: 'string', positional: 0, required: true },
          bg: { type: 'asset', kind: 'image' },
        },
        body: 'clauses',
        events: { enter: {}, idle: { args: [{ type: 'duration' }] } },
      },
      hotspot: {
        parent: ['room.room'],
        args: {
          name: { type: 'string', positional: 0, required: true },
          mask: { type: 'asset', kind: 'mask' },
          area: { type: 'shape', prop: true },
          sprite: { type: 'asset', kind: 'image', prop: true, reactive: true },
          cursor: { type: 'enum', values: ['pointer', 'look', 'back'], prop: true },
        },
        modifiers: ['if'],
        body: 'clauses',
        events: { click: {}, use: { args: [{ type: 'item', wildcard: true }] }, hover: {} },
      },
    },
  },
  {
    id: 'timer',
    version: '1.0.0',
    commands: {
      timer: {
        args: {
          name: { type: 'string', positional: 0, required: true },
          duration: { type: 'duration', positional: 1 },
          stop: { type: 'bool', flag: true },
          hud: { type: 'enum', values: ['countdown'] },
        },
        body: 'clauses',
        events: { timeout: {} },
      },
    },
  },
  {
    id: 'debate',
    version: '1.0.0',
    commands: {
      debate: {
        args: {
          topic: { type: 'text', positional: 0, required: true },
          timer: { type: 'duration' },
        },
        body: 'script',
        returns: { type: 'string' },
        events: { weak: { args: [{ type: 'string' }] }, timeout: {}, loop: {} },
      },
      present: {
        args: {
          collection: { type: 'string', positional: 0, required: true },
          prompt: { type: 'text' },
        },
        returns: { type: 'item' },
      },
    },
    tags: { weak: { paired: true, arg: { type: 'string', required: true } } },
  },
  {
    id: 'play',
    version: '1.0.0',
    commands: {
      play: {
        args: {
          play: { type: 'play', positional: 0, required: true },
          digits: { type: 'number' },
          answer: { type: 'string' },
          visitor: { type: 'expr' },
        },
        returns: { type: 'any' },
      },
      screen: {
        args: { screen: { type: 'screen', positional: 0, required: true } },
        returns: { type: 'any' },
      },
    },
  },
  {
    id: 'inventory',
    version: '1.0.0',
    functions: {
      give: { effect: 'write', minArgs: 1, maxArgs: 1 },
      take: { effect: 'write', minArgs: 1, maxArgs: 1 },
      has: { minArgs: 1, maxArgs: 1 },
    },
  },
  { id: 'effects', version: '1.0.0', tags: { glitch: { paired: true } } },
]
export const sampleCharacters: BindEnvironment['characters'] = {
  hina: {
    groups: {
      outfit: ['uniform', 'casual'],
      face: ['normal', 'smile', 'shy', 'surprised', 'sad', 'think', 'blush'],
      extra: ['wet'],
    },
    motions: ['peek', 'fidget', 'shy'],
  },
  judge: { groups: { face: ['normal', 'angry'] } },
  rin: { groups: { face: ['normal', 'think', 'smug', 'surprised'] } },
  chiyo: { groups: { face: ['normal', 'think'] } },
  tanaka: { groups: { face: ['normal', 'tired', 'smile', 'angry'] } },
  suzuki_fake: { groups: { face: ['normal', 'smile', 'blank'] } },
}
export function testEnvironment(extra: PluginSchemas[] = []): BindEnvironment {
  return { registry: createRegistry([...samplePlugins, ...extra]), characters: sampleCharacters }
}
