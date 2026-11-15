# @hoshigraph/devtools

开发模式的浏览器调试浮层（D175–D179）。只由 dev-server 的开发入口导入，正式构建不包含它。

```ts
const detach = attachDevtools({ handle, element, root })
```

`handle` 来自 `startGame({ dev: true })`，`element` 是游戏容器（浮层接管它的位置与尺寸，`detach()` 时还原），`root` 是项目的绝对路径（经 Vite 的 `/__open-in-editor` 在编辑器中打开源码）。

- 界面渲染在 Shadow DOM 中，项目主题不影响浮层。展开时停靠在右侧，收起时只剩左下角的状态条；`` ` `` 键切换，焦点在输入控件中时不响应。偏好存在 localStorage。
- 页签：位置（`exec.where`）、变量（`state.get` / `state.set`）、跳转（`program.outline` 与 `exec.jump`）、预设（`presets.*`）。只在 `DevShell.changes()` 变化时重新请求。
- 错误：编译错误是不挡操作的卡片；运行时错误挡住游戏，提供隐藏、重新开始、返回标题、重启本段。`reloaded` 按 `how` 分为短提示与需要手动关闭的卡片。
- 设备框：自由、16:9、4:3、21:9 按比例适配可用区域；手机横竖屏按真实 CSS 像素显示，放不下时等比缩小并标注。安全区叠加层使用外壳的 `viewport()`。
- 纯函数 `frameRect`（设备框几何）与 `kindOf` / `parseValue`（变量编辑）单独导出并有测试。
