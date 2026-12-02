# @hoshigraph/ui-kit

The React DOM layer provides slots, default components, and the default theme.

- `UiRoot` has four layers, `overlay`, `dialog`, `hud`, and `system`, selected by slot name prefix. It renders the runtime's `mounted` slots (mounted by waiting commands) and `shell` UI (the shell's own screens, such as the quick menu and save/load). Slots with `null` props are hidden.
- The root scales with the viewport and exposes CSS variables including `--hg-scale`, `--hg-visible-*`, and `--hg-safe-*`. The theme CSS defines the anchoring rules.
- `UiHost` (React context) provides the engine clock `clock`, current frame `mode()`, `inline()` for executing inline commands, and shell actions for save, load, rollback, backlog, skip, and auto. `playMode()` reads the current playback mode and `toggle('skip' | 'auto')` switches between the mutually exclusive modes. Components subscribe to logical ticks with `useNow()`.
- Default components include `Textbox` (reveals text progressively, triggers `{~motion}` and `{@command}` when reached, and does not replay actions already passed after load or rollback), `Choice` (includes a countdown bar for timed choices), `QuickMenu` (rollback, backlog, skip, auto, save, and load, with active skip and auto buttons highlighted), `SaveLoad`, and `Backlog` (`system.backlog` lists entries oldest first and opens at the latest one. It recognizes std-vn's `say`, `choice` with the selected option marked, and `input`. Other kinds display `show.text` or the kind name. Clicking an entry rolls back to it).
- `reveal(runs, elapsed, complete)` is a pure function for progressive text reveal that replacement components can reuse directly.
- The default theme is `@hoshigraph/ui-kit/default.css`. It animates only `transform` and `opacity` and does not use `backdrop-filter`.

Slot prop types are defined in `@hoshigraph/plugin-sdk` (`TextboxProps`, `ChoiceProps`, `BacklogProps`, etc.).
