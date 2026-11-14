# @hoshigraph/dev-server

`createDevServer({ root, port?, host? })` 启动 Vite，返回 `{ url, close() }`。默认端口 5173，端口 0 自动分配；默认只监听本机。项目不需要 `index.html` 或 `vite.config`。

虚拟入口加载默认 CSS 与 `@hoshigraph/runtime`；`virtual:hoshi/game` 提供 `GameBundle`。项目加载、编译及 VM 参数组装复用 project 包，成功后按 C5.6 写入变更的锁文件。插件保持加载顺序；工作区插件优先取包 exports 的 `@hoshigraph/source` 条件，安装的插件取 manifest 的 `runtime` 路径。无 runtime 的声明型插件使用空 setup 保留元数据。已有 `migrate` 函数从配置模块导入浏览器。

素材递归扫描 `assets/`，名称为相对路径去扩展名，URL 分段编码。图片优先 avif、webp、png、jpg，音频优先 ogg、mp3、m4a。跨图片/音频重名时图片优先；其余扩展名排在标准格式之后，按文件名排序。保留纯色名不加入清单；不跟随目录符号链接。服务器生命周期内每个冲突名只警告一次。

`scripts/`、`characters/`、`data/`、`assets/` 和配置改动合并约 50 ms 后重新编译、失效模块缓存并整页刷新。配置使用 project 的 `fresh` 选项绕过 Node 的模块缓存；配置引用的其他模块不在本阶段的监听范围。自动生成的锁文件与临时文件不触发刷新。

项目与编译诊断在页面显示，带源区间的诊断转成从 1 开始的行列号；有错误时不加载游戏。无法预料的构建/文件读取异常使用 **HS5401**（`Development bundle failed`），同样显示错误页面。缺失素材由渲染器处理，本包只报告重名冲突，不增加缺失素材诊断码。
