# VectorMint

A local bitmap-to-SVG tracer for logos, icons, stickers, flat illustrations, and line art. Import PNG, JPG, or WebP; compare the preview; download or copy editable SVG paths.

纯浏览器运行的位图转 SVG 工具，适合 Logo、图标、贴纸、扁平插画和线稿。导入 PNG、JPG 或 WebP，对照预览，再下载或复制可编辑的 SVG 路径。内置工具在本地处理图片，无需上传。

## Start / 开始使用

Open `index.html` directly, or use the local server with Node.js 20+:

直接打开 `index.html`，或使用 Node.js 20+ 启动本地服务器：

```sh
npm start
```

Open <http://127.0.0.1:4173>. When available, HTTP hosting runs tracing in a Web Worker so controls stay responsive and newer work can cancel an older render. Direct `file://` use falls back to the main thread and can pause the page on complex images.

打开上述地址。通过 HTTP 访问且 Worker 可用时，描摹放在 Web Worker 中运行，可取消过时任务；直接以 `file://` 打开时使用主线程回退，复杂图片可能暂时阻塞页面。

No build step or runtime package installation is required. For GitHub Pages or another static host, publish the complete app, including `core/`, `vendor/`, `worker.js`, and `examples/`.

无需构建或安装运行依赖。部署到 GitHub Pages 等静态托管时，请保留完整目录，包括 `core/`、`vendor/`、`worker.js` 和 `examples/`。

## Tools / 工具

| Control / 控件 | Built-in choices / 内置选项 |
| --- | --- |
| Palette size / 颜色数量 | Any integer from 2–64; quick buttons for 8, 16, 24, 32, 42, 52, 64 / 可选 2–64 任意整数及常用快捷档位 |
| Tracing engine / 描摹引擎 | VectorMint contours; ImageTracerJS 1.2.6 / 原生轮廓、ImageTracerJS 曲线描摹 |
| Color quantization / 颜色量化 | Oklab K-means, RGB K-means, Median cut, Octree, Popularity / 五种调色板生成算法 |
| Native path reduction / 原生路径简化 | Ramer–Douglas–Peucker, Visvalingam–Whyatt, Radial distance; collinear-only mode / 三种简化算法及仅合并共线点 |
| Edge assistance / 边缘辅助 | Sobel, Canny-lite, Scharr, Prewitt; Off / 四种边缘保护算法及关闭 |
| Sharpening / 锐化 | Gaussian unsharp mask, Laplacian; Off; strength 0–2 / 两种锐化算法及关闭，强度 0–2 |
| Modes / 模式 | Color blocks, Logo/Icon, Monochrome / 彩色块面、Logo/图标、黑白线稿 |

Presets are Fast (8 colors), Balanced (16), High (24), Ultra (32), Fidelity (64), and Comic & illustration (64). Each also sets detail, smoothing, denoise, and edge assistance. Color counts are a maximum: simpler images may use fewer colors.

预设包含快速（8 色）、标准（16 色）、高清（24 色）、超清（32 色）、保真（64 色）和漫画插画（64 色），同时调整细节、平滑、去噪和边缘辅助。所选颜色数量是上限，简单图片可能使用更少颜色。

Native curve fitting and the path-reduction selector apply to the native engine. ImageTracerJS performs its own line/curve fitting. Monochrome uses the native threshold/contour pipeline and disables color-palette and engine controls.

原生曲线拟合和路径简化选择用于原生引擎；ImageTracerJS 使用自己的直线与曲线拟合。黑白模式使用原生阈值与轮廓流程，不使用彩色调色板或引擎选择。

For comic panels, start with Comic or Fidelity, compare against the source, and lower denoise if fine ink or small color regions disappear. Background removal is off by default. When enabled, it removes a dominant border color only where connected to the border, preserving enclosed details of the same color. Checkerboard, white, and dark preview backgrounds help inspect transparency without changing exported SVG colors.

漫画图片可从漫画或保真预设开始；若细线或小色块消失，降低去噪并对照原图。默认关闭背景移除；开启后，仅移除与边缘相连的主要背景色，保留内部同色细节。棋盘、白色和深色预览底色便于检查透明区域，不改变导出颜色。

## Output and limits / 输出与限制

The pipeline resizes to the selected working detail, optionally sharpens, generates a bounded palette, reassigns small color islands to adjacent colors, and traces the remaining regions. Both color engines share the selected palette and prepared region labels. ImageTracerJS receives fixed colors with its additional palette-refinement and blur stages disabled.

流程先按所选细节缩放，可选锐化，再生成有限调色板，将小色块合并到相邻颜色并描摹区域。两个彩色引擎共用所选调色板和预处理标签；ImageTracerJS 不会额外重算调色板或模糊图片。

Both engines retain exact vector coverage beneath fitted paths to prevent holes between independently fitted colors; fitted output is clipped to the original visible footprint where transparency is present. The native engine adds this underlay when smoothing is enabled, while ImageTracerJS always includes it. This increases SVG size and can retain pixel-shaped boundary detail. For direct contours without an underlay, select the native engine and set smoothing to zero; ImageTracerJS still fits curves and keeps its underlay at zero smoothing. SVGs contain vector paths, with no embedded bitmap.

两个引擎均在拟合路径下保留精确覆盖的矢量底层，防止独立拟合颜色之间出现孔洞；存在透明区域时，将拟合结果裁剪在原始可见区域内。原生引擎在启用平滑时添加底层，ImageTracerJS 则始终保留。代价是 SVG 更大，边缘可能保留像素轮廓细节。需要不带底层的直接轮廓时，请选择原生引擎并将平滑设为零；ImageTracerJS 即使平滑为零，仍进行曲线拟合并保留底层。导出内容为矢量路径，不嵌入位图。

This is palette-based tracing, capped at 64 colors. It does not preserve every color in a 24-bit image. Photographs, gradients, paint textures, and densely detailed comic pages may lose tonal detail or create large SVGs; inspect representative samples before relying on a preset.

这是最多 64 色的调色板描摹，不会逐色保留 24-bit 图片。照片、渐变、绘画纹理和细节密集的漫画可能损失层次或生成较大的 SVG，使用预设前应检查代表性样本。

Pixels with alpha ≤18 are treated as transparent; remaining traced regions are opaque. Continuous partial transparency is not preserved, although sharpening itself leaves alpha unchanged. Background removal also creates transparent regions.

alpha ≤18 的像素视为透明，其余描摹区域输出为不透明；连续半透明不会被完整保留。锐化步骤本身不修改 alpha，背景移除也会产生透明区域。

Files over 750 MiB or images over 80 megapixels are rejected. PNG, JPEG, and WebP dimension checks run before full decoding where their headers permit. Resize large artwork before importing; highly fragmented artwork can exceed tracing complexity limits even within the file limits.

拒绝超过 750 MiB 或 8000 万像素的输入；PNG、JPEG 和 WebP 会尽量先读文件头检查尺寸。大图建议先缩小；高度碎片化的图片即使未超出文件限制，也可能触及描摹复杂度限制。

## Add-ons / 扩展

Load local JavaScript from the Add-ons menu to register quantizers, tracers, simplifiers, sharpening tools, or edge detectors. Registrations last for the current page session and appear in the corresponding selectors. Add-ons can access images and the network; load files you trust.

通过扩展菜单加载本地 JavaScript，可添加颜色量化、描摹、路径简化、锐化和边缘检测工具；注册仅在当前页面会话生效，并出现在相应下拉菜单。扩展可访问图片和网络，请仅加载可信文件。

See [the add-on API](docs/addons.md) and [the working example](examples/contrast-plugin.js).

参见 [扩展 API](docs/addons.md) 和 [可运行示例](examples/contrast-plugin.js)。

## Development / 开发验证

Node.js 20+ is required for the development tools. Install the pinned test dependency and Chromium, then run the unit and browser checks:

开发工具需要 Node.js 20+。安装锁定版本的测试依赖及 Chromium 后运行单元与浏览器检查：

```sh
npm ci
npm test
npx playwright install chromium
npm run test:browser
```

Tests cover palette fidelity, transparency, region coverage, denoise, simplification, sharpening, both engines, and all five add-on hooks. Browser checks exercise the app flow and rendered output. Test commands are verification procedures; they do not establish perfect fidelity for every input.

测试涵盖调色板保真、透明区域、区域覆盖、去噪、简化、锐化、两个引擎和五类扩展接口；浏览器检查覆盖实际操作和渲染输出。测试通过不代表所有输入均能完美还原。

## Credits and license / 署名与许可

Made by Marcel330-ait. VectorMint code is [MIT licensed](LICENSE). The bundled ImageTracerJS source is distributed under the Unlicense; see [its license and pinned upstream provenance](vendor/README.md).

由 Marcel330-ait 制作。VectorMint 代码采用 [MIT 许可](LICENSE)；随附 ImageTracerJS 采用 Unlicense，版本与来源参见 [依赖说明](vendor/README.md)。
