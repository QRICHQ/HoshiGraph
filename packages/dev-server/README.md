# @hoshigraph/dev-server

`createDevServer({ root, port?, host? })` 启动 Vite，返回 `{ url, close() }`。默认端口 5173，端口 0 自动分配；默认只监听本机。项目不需要 `index.html` 或 `vite.config`。

虚拟入口加载默认 CSS 与 `@hoshigraph/runtime`；`virtual:hoshi/game` 提供 `GameBundle`。项目加载、编译及 VM 参数组装复用 project 包，成功后按 C5.6 写入变更的锁文件。插件保持加载顺序；工作区插件优先取包 exports 的 `@hoshigraph/source` 条件，安装的插件取 manifest 的 `runtime` 路径。无 runtime 的声明型插件使用空 setup 保留元数据。已有 `migrate` 函数从配置模块导入浏览器。

素材递归扫描 `assets/`，名称为相对路径去扩展名，URL 分段编码。图片优先 avif、webp、png、jpg，音频优先 ogg、mp3、m4a。跨图片/音频重名时图片优先；其余扩展名排在标准格式之后，按文件名排序。保留纯色名不加入清单；不跟随目录符号链接。服务器生命周期内每个冲突名只警告一次。

`scripts/`、`characters/`、`data/`、`assets/`、`logic/`、插件及配置改动合并约 50 ms 后重新编译，失效 `virtual:hoshi/game` 并由入口的 HMR accept 调用 `handle.reload`。配置、插件及逻辑的导入依赖通过 Vite 模块加载器刷新，自动生成的锁文件不触发更新。已有游戏在编译错误时继续运行，`hoshi:diagnostics` 自定义事件把行列映射后的诊断交给 `handle.diagnostics`，成功后发送空列表清除。首次编译失败、尚未创建游戏的页面在修复后重新加载；主题文件增删仍沿用入口刷新，CSS 内容编辑继续使用 CSS HMR。

项目与编译诊断在页面显示，带源区间的诊断转成从 1 开始的行列号；首次有错误时不加载游戏，后续错误保留最后成功的游戏模块。无法预料的构建/文件读取异常使用 **HS5401**（`Development bundle failed`）。缺失素材由渲染器处理，本包只报告重名冲突，不增加缺失素材诊断码。

调试服务器使用独立随机端口 `ws://127.0.0.1:<port>/hoshi/debug`，与可配置对外监听的 Vite 隔离，始终只绑定回环地址。每次启动生成随机 token，经虚拟入口和 `.hoshi/debug.json`（`{ url, token }`）分发，关闭删除本实例的发现文件。连接须带 `?token=...`，页面另带 `&role=page`；外部连接发送 JSON-RPC 2.0。转发到最后连接的页面，重新映射请求 ID 避免客户端冲突；页面替换、断开及 30 秒超时会返回错误。

预设由页面经同一连接发起 `presets.list/read/write` 存储请求，外部协议仍为运行器的 `presets.list/apply/save`。文件位于 `.hoshi/presets/<name>.yaml`，名字仅允许字母、数字、下划线和连字符，写入使用临时文件原子替换。传输使用标准 `-32700` / `-32600`，运行器错误原样转发；无页面或连接失效为 `-32000`，不新增 HS 码。

素材清单附带 SHA-256 内容哈希，运行器比较旧新 bundle 后给出 `report.assets`。页面可读取 `handle.reload` 返回值、监听入口派发的 DOM `hoshi:reloaded`（`event.detail` 为完整报告），或订阅调试 `reloaded` 通知。同名素材内容编辑也能获知，舞台缓存失效由舞台侧接入。虚拟入口及 WebSocket 客户端只属于开发服务器，正式导出不引用它们。
