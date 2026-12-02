# @hoshigraph/devtools

The browser debugging overlay for development mode. Only the dev-server development entry imports it. Production builds exclude it.

```ts
const detach = attachDevtools({ handle, element, root })
```

`handle` comes from `startGame({ dev: true })`. The `element` is the game container (the overlay takes over its position and dimensions and restores them on `detach()`). The `root` is the absolute project path used to open source files in the editor via Vite's `/__open-in-editor`.

- The UI renders in a Shadow DOM that isolates it from project themes. It docks on the right when expanded and collapses to a status bar at the bottom left. The `` ` `` key toggles it unless an input control has focus. Preferences are stored in localStorage.
- Tabs cover location (`exec.where`), variables (`state.get` / `state.set`), jump (`program.outline` and `exec.jump`), and presets (`presets.*`). They fetch again only when `DevShell.changes()` changes.
- Compilation errors appear in nonblocking cards. Runtime errors block the game and offer actions to hide the error, restart, return to the title, or restart the current section. Depending on `reloaded`'s `how` value, the overlay shows a brief notice or a card requiring manual dismissal.
- Device frames in free, 16:9, 4:3, and 21:9 modes fit the available area proportionally. Landscape and portrait phone frames use actual CSS pixels, scaling down proportionally with an indicator if space is insufficient. The safe-area overlay uses the shell's `viewport()`.
- The pure functions `frameRect` (device frame geometry) and `kindOf` / `parseValue` (variable editing) have separate exports and tests.
