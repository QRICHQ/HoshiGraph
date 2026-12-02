# @hoshigraph/stage

The PixiJS stage provides the Canvas layers in the layer stack (`stage` and `fg`), the reconciler, transitions, motions, and placeholders.

- `Reconciler` (`src/present.ts`) is pure logic. It takes a render frame (nodes, intents, mode) and samples the scene by logical tick. It has no Pixi dependency and can be tested in Node.
  - `live` plays a transition only when the node changes and the batch contains a transition intent for it. A `move` intent interpolates position. Motions add offsets according to their sampling functions.
  - `restore` applies targets immediately and clears active transitions, motions, and screen effects.
  - A transition whose key ends in `/*` affects the entire stage. The renderer freezes the previous scene, then applies `fade` (through black) or `dissolve` (cross-dissolve).
  - A node's `motions` are local motion names (for example, `peek: preset:peek_from_side` in a character definition) resolved before the global motion registry.
- `Stage` (`src/stage.ts`) synchronizes samples to Pixi, scaling and letterboxing for the viewport, covering the visible area with `fit: 'cover'` backgrounds, and compositing layered sprites. The runtime calls `render(frame)` each frame without using Pixi's ticker.
- Assets resolve through `AssetLookup` (logical name → URL). `black`, `white`, and `#rrggbb` are solid colors. Missing backgrounds display a checkerboard. Missing sprites display a silhouette box in the character's theme color. Development mode reports each missing name once. A layered sprite can omit its `base` layer.

The first phase of M2 implements only `fade` and `dissolve`. Other transitions fall back to `dissolve` with a warning. Camera, tint, and weather visuals are outside this phase.

- When a single node changes images, the new image fades from 0 to 1 over the old one. The old image remains opaque until the last 30%, then fades out to cover pixels outside the new silhouette. Coverage in overlapping areas stays above 0.9, avoiding transparency at the midpoint.
- Texture cache: `stage.invalidate(names)` reloads the named assets on the next frame after a hot update modifies, adds, or deletes them. Reload URLs carry a version query to bypass the browser cache. Old textures are unloaded from Pixi's asset cache. `destroy()` unloads all textures.
