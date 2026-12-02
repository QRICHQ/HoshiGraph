# std-stage

The M1 stage logic plugin has ID `stage`. It updates state and emits effects without rendering or reading player settings.

Commands:

```hoshi
@scene classroom with fade(1s)
@show hina.smile at left layer=main with slide_in(0.3s)
@hide hina with dissolve(0.3s)
@move hina to right 0.8s
@camera zoom 1.3 on hina 0.6s
@camera reset
@shake screen strong
@flash white 0.2s
@tint sepia 0.3s
@tint clear
@weather rain fade_in=1s
@weather clear
```

`scene/show/hide/move/camera` wait for their own effects by default. `shake/flash/tint/weather` do not. The VM handles the common `wait`, `nowait`, and `@wait` forms. Position is one of `left/center/right`, with show defaulting to `center`. Layer is one of `bg/main/fg` and defaults to `main`. Repeated show updates position and layer in place, preserving array order. Moving a character who is offstage reports a diagnostic and is ignored without producing a move effect. Camera zoom defaults to 1 and target to null. Reset restores both. The duration can also be named `duration=`. Tint takes a filter name string, and `clear` clears it.

Initial value of the `stage` slice:

```json
{
  "background": null,
  "shown": [],
  "appearance": {},
  "camera": { "zoom": 1, "target": null },
  "tint": null,
  "weather": null
}
```

Each `shown` entry is `{character, position, layer}`, and array order gives stacking order. The `appearance` map has shape `{characterId:{group:attribute}}`. Attributes replace others in the same group and preserve other groups. Unknown attributes produce an English diagnostic and are ignored. Hide removes only the sprite. Scene sets the background and clears shown. Both preserve appearance. Weather stores `rain/snow`, with clear represented by null. Transition effects include `op/target/transition`. The first transition argument gives the duration in milliseconds, defaulting to 0.

Provides a stateless `stage` method object. `setAppearance(ctx, character, attrs)` merges appearance by the groups in `ctx.characters`. `motion(ctx, character, name, args)` emits a motion effect of duration 0. The service reads and writes the stage slice through the caller's context.

Registered motion schemas are jump, bounce, wave, shake, shiver, nod, tilt, point, sigh, and twitch. Transition schemas are fade, dissolve, slide_in, wipe, and pixelate. M1 performs neither rendering nor animation sampling.
