# std-audio

The M1 audio logic plugin has ID `audio`. It provides no services and does not play audio itself.

```hoshi
@music theme loop fade_in=1s fade=0.5s
@ambient rain loop fade_in=0.5s
@sfx bell
@voice greeting
@stop music fade=1s
@stop ambient
@stop voice
@stop all fade=0.5s
```

The `audio` slice starts as `{music:null, ambient:null}`. Each channel is null or `{asset, loop}`. An omitted loop defaults to false. Playing again replaces that channel without affecting the other. sfx and voice produce only one-shot effects and do not write to the slice. stop specifies its target with a separate enum argument. voice leaves continuous channels intact. all clears both channels and tells the host to stop all playback.

Playback effects record the asset, loop, fade_in, and fade. The logical duration is the longer of the two fades (fade-in and fade-out run concurrently). A stop effect uses fade as its duration, defaulting to 0. Commands do not wait by default. Use `wait` or a later `@wait` to wait. Volume is a player setting. M1 leaves it to the audio host without reading or storing it in the audio slice.
