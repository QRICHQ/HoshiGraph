import { defineCommand, definePlugin } from '@hoshigraph/plugin-sdk'

export default definePlugin({
  id: '__ID__',
  setup(api) {
    // In a script: @__ID__.hello text="hi" (or @hello while no other plugin uses the name)
    api.command(
      'hello',
      defineCommand({
        // Scripts are checked against this schema; inside run, read ctx.args.text.
        args: { text: { type: 'string', default: '' } },
        run: (ctx) => ctx.done(),
      }),
    )
  },
})
