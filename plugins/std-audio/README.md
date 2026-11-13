# std-audio

M1 的音频逻辑插件，id 为 `audio`。不提供服务，不实际播放音频。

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

切片 `audio` 初始为 `{music:null, ambient:null}`。每路声道为 null 或 `{asset, loop}`；省略 loop 时为 false。再次播放会替换该声道，不影响另一路。sfx 与 voice 只产生一次性动效，不写入切片。stop 以独立枚举参数指定目标；voice 不改变持续声道，all 清空两路并通知宿主停止全部播放。

播放动效记录素材、loop、fade_in 和 fade；逻辑时长为两种淡变时长的最大值（同时淡入淡出）。stop 动效时长取 fade，省略时为 0。指令默认不等待，可用 `wait` 或后续 `@wait` 等待。音量属于玩家设置，M1 不读取或存入音频切片，留待音频宿主处理。
