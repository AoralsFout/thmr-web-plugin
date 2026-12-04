# thmr-web-plugin

THMR 电台的网页浮动播放器。使用 Node.js 24 和 npm 构建。

```sh
npm ci
npm run dev
npm run build
```

构建生成单文件 `dist/thmr.js`，包含播放器样式。将文件部署到静态站点后，在宿主页引入即可。

```html
<script src="/thmr.js"></script>
```

插件在 DOM 可用时自动挂载，播放器的内部 ID 和 CSS 选择器都局限在 Shadow DOM 中。同一文档重复引入时只挂载一个播放器。

开发页面 `index.html` 加载源码，`importTest.html` 加载构建产物。频道、状态和直播流来自 [THMR Radio](https://radio.yunmoan.cn)，浏览器可以按自身策略拦截自动播放。

## 模块职责

| 模块 | 权威来源 |
| --- | --- |
| `src/main.ts` | 挂载顺序与模块间接线 |
| `src/radio.ts` | Radio 地址、频道目录、频道与码率选择、直播地址、曲目状态轮询 |
| `src/playback.ts` | 音频元素的播放与音量操作，调用 `src/spectrum.ts` 管理频谱绘制 |
| `src/preferences.ts` | 外观选项、系统偏好、音量和浮窗位置的存储、旧值读取 |
| `src/widget.ts` | 渲染模板、曲目、设置与控件状态，调用 `src/drag.ts` 管理拖拽和贴边 |
| `src/styles/style.css` | 播放器的视觉样式与动效 |

选台时尽量沿用当前码率。码率变更仅更新直播源，切台会取消旧台的状态请求并开始新轮询。音量以音频元素为准，外观与音量新值使用 `thmr-web-plugin:` 前缀保存，读取时兼容原有存储键。

拖拽或用方向键移动浮窗后，位置会保存在当前站点的浏览器存储中，刷新或重新打开页面时自动恢复。窗口变小时，浮窗会尽量保持在可见范围内。

## 验证

```sh
npx playwright install chromium
npm test
```

`npm test` 执行严格类型检查、构建、AST 依赖规则和 Chromium 嵌入测试。AST 检查入口为 `npm run check:architecture`。增加模块或修改依赖方向时，同步更新规则与职责说明。
