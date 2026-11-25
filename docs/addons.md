# VectorMint add-on API / 扩展 API

Load a local `.js` file through **Add-ons → Load JS**. It runs immediately and registers tools for the current page session. Choose the new entry in its matching selector; use **Remove add-ons** or reload the page to clear registrations.

在 **扩展工具 → 加载 JS** 中选择本地 `.js` 文件。代码会立即运行并注册当前会话的工具；随后在对应下拉菜单中选择新选项。点击 **移除扩展** 或刷新页面可清除注册。

Add-ons execute with app privileges and can access loaded images and the network. Load trusted files. This API is an extension mechanism, not a sandbox.

扩展与应用拥有相同执行权限，可访问已载入图片和网络。请仅加载可信文件；此接口不提供隔离沙箱。

## Registration / 注册

Use the global `VectorMintPlugins.register` function from a classic script, without a bundler or module imports:

使用全局 `VectorMintPlugins.register` 注册，采用普通脚本，无需打包或模块导入：

```js
VectorMintPlugins.register({
  kind: "sharpen",
  id: "gentle-contrast",
  label: "Gentle contrast / 柔和对比",
  run({ pixels, amount }) {
    const result = new Uint8ClampedArray(pixels);
    const gain = 1 + Math.max(0, Math.min(2, amount)) * 0.15;
    for (let i = 0; i < result.length; i += 4) {
      if (result[i + 3] === 0) continue;
      for (let c = 0; c < 3; c++) {
        result[i + c] = 128 + (result[i + c] - 128) * gain;
      }
    }
    return result;
  },
});
```

The ID must match `^[a-z][a-z0-9-]{1,47}$`; the label must contain 1–100 characters. IDs must be unique within each kind. The selector value becomes `plugin:<id>`. A file may register several tools.

ID 需符合上述规则，标签长度为 1–100 个字符。同一类别内 ID 不可重复；下拉框内部值为 `plugin:<id>`。一个文件可以注册多个工具。

Callbacks are synchronous and return their result directly; Promises are unsupported. Files are evaluated in the page and again in tracing workers, so initialization must work without `window`, `document`, or DOM elements. Do not depend on shared mutable state between the page and worker. Wrap helper declarations in an IIFE to avoid global-name collisions.

回调须同步返回结果，不支持 Promise。脚本会在页面及描摹 Worker 中分别执行，初始化不可依赖 `window`、`document` 或 DOM，也不可假设主线程与 Worker 共享可变状态。辅助声明建议包在 IIFE 中，避免全局名称冲突。

## Callback contracts / 回调约定

All `pixels` buffers contain straight RGBA bytes in row-major order, with `width * height * 4` entries. Preserve inputs unless the contract explicitly gives a copy. Coordinates and dimensions refer to the working image after resizing.

所有 `pixels` 均为逐行排列的非预乘 RGBA 字节，长度为 `width * height * 4`。除明确提供副本的情况外，应保留输入不变。尺寸和坐标均对应缩放后的工作图片。

| `kind` | `run` arguments / 参数 | Return value / 返回值 |
| --- | --- | --- |
| `quantizer` | `{ pixels, width, height, colors }` | Nonempty `[[r,g,b], ...]` with at most `colors` entries; finite channels in 0–255 / 非空 RGB 调色板，条目不超过所选颜色数，通道有限且在 0–255 内 |
| `tracer` | `{ pixels, width, height, settings, palette, assignments, helpers }` | `{ svg, paths }`, with SVG text and a finite path count / SVG 字符串及有限数值路径计数 |
| `simplifier` | `{ points, epsilon }` | An array of at least three finite `[x,y]` points / 至少三个有限二维点 |
| `sharpen` | `{ pixels, width, height, amount }` | A `Uint8ClampedArray` of the original length / 与输入等长的钳位字节数组 |
| `edge` | `{ pixels, width, height }` | A `Uint8Array(width * height)`, using 1 for protected edges and 0 elsewhere / 边缘保护掩码，1 表示保护，0 表示普通区域 |

### Quantizer / 颜色量化

`colors` is the requested upper bound, from 2 to 64 in the UI. The application rounds valid palette channels to integers, then assigns visible pixels to their nearest palette color in Oklab. Ignore hidden RGB from pixels whose alpha is ≤18; those pixels become transparent in tracing. Return a placeholder color for an entirely transparent input, rather than an empty palette.

`colors` 是所选颜色上限，界面范围为 2–64。应用会将有效通道四舍五入，再按 Oklab 最近色分配像素。alpha ≤18 的像素应忽略其隐藏 RGB；全透明输入需返回一个占位颜色，不能返回空调色板。

### Tracer / 描摹

`palette` contains RGB triples. `assignments` is an `Int16Array` with one palette index per pixel and `-1` for transparency. These labels precede denoise and background removal. To use the shared preparation, call:

`palette` 为 RGB 数组；`assignments` 是每像素一个索引的 `Int16Array`，`-1` 表示透明，尚未应用去噪和背景移除。可调用公共预处理：

```js
const labels = helpers.prepareAssignments(
  pixels, width, height, assignments, palette, settings
);
```

Or delegate to the native tracer, which also performs preparation:

或调用原生描摹辅助函数，其中已包含预处理：

```js
return helpers.trace(pixels, width, height, settings, palette, assignments);
```

Return a self-contained SVG with its namespace and matching `viewBox`. `paths` is for display statistics. Tracer add-ons are used in color and Logo/Icon modes; Monochrome uses the native pipeline.

请返回包含命名空间与正确 `viewBox` 的完整 SVG；`paths` 用于界面统计。描摹扩展用于彩色及 Logo/图标模式，黑白模式使用原生流程。

### Simplifier / 路径简化

`points` is a copied closed contour with no repeated closing endpoint; close it implicitly. `epsilon` is the native smoothing value in working-image pixels. Return at least three finite points, preserve winding, and avoid crossing edges or destroying holes. The simplifier hook applies to the native engine, including Monochrome.

`points` 是已复制的闭合轮廓，末尾不重复起点，按隐式闭合处理。`epsilon` 为以工作像素计的原生平滑值。需保留至少三个有限点、轮廓方向与孔洞，避免边交叉。接口用于原生引擎，包括黑白模式。

### Sharpening and edges / 锐化与边缘

Sharpening runs before palette generation. The hook receives a copy of the input buffer and UI strength `amount` from 0 to 2. Preserve alpha, skip fully transparent pixels, and prevent hidden RGB in transparent neighbors from affecting visible pixels. The contrast example demonstrates the hook; it is not an additional built-in sharpening algorithm.

锐化在生成调色板前运行。回调接收输入副本与 0–2 强度。需保留 alpha、跳过全透明像素，并防止透明邻居隐藏 RGB 污染可见像素。对比度示例用于展示扩展接口，不属于额外内置锐化算法。

Invalid palette, pixel, mask, and contour results produce an error. Selecting a missing registration also fails clearly. Validate an add-on against opaque, transparent, and small inputs before using it on important artwork.

无效的调色板、像素、掩码或轮廓会报错，选中的扩展注册缺失也会明确报错。使用前可用不透明、透明和小尺寸图片检查扩展行为。
