# 录屏截图大师 (MV3 Clean Edition)

基于「录屏截图大师」v1.0.7 移植的 **Manifest V3** 净化版浏览器扩展，兼容现代 **Google Chrome**、**Microsoft Edge** 及其他 Chromium 内核浏览器。

## 主要改动

- **Manifest V3 架构迁移**：使用 Service Worker (`src/sw.js`) + Offscreen Document (`src/offscreen/offscreen.html`) 承接原 MV2 后台页面逻辑，并通过 `src/offscreen/offscreen-shim.js` 与 `src/mv3-compat.js` 保持所有前端页面与编辑器的兼容性。
- **隐私与外链清理**：移除第三方追踪上报 SDK、设备指纹采集、Cookie/网络请求代理、Google Analytics、`webRequest` 拦截权限及外部 Google Fonts 请求。

## 目录结构

```text
├── src/                  # Manifest V3 扩展源码（可直接“加载已解压的扩展程序”）
│   ├── manifest.json
│   ├── sw.js             # MV3 Service Worker
│   ├── mv3-compat.js     # 扩展页面 MV3 兼容层
│   ├── offscreen/        # 离屏文档与 API 桥接层
│   ├── popup/            # 弹窗界面
│   ├── options/          # 设置页
│   ├── preview/          # 录屏预览与导出页
│   ├── assets/editor/    # 截图编辑器
│   └── ...
├── tools/                # 打包与自动化测试脚本
│   ├── build.mjs         # 构建 unpacked / .zip / .crx
│   ├── build-crx3.mjs    # CRX3 签名打包器
│   ├── patch-src.mjs     # 从原版 MV2 提取并清理生成 src/
│   └── test-ext.mjs      # Playwright 端到端测试脚本
└── dist/                 # 构建产物（已被 .gitignore 忽略，含私钥 signing-key.pem）
```

## 安装使用

1. 打开浏览器扩展管理页（Chrome：`chrome://extensions`，Edge：`edge://extensions`）。
2. 开启 **开发者模式**。
3. 点击 **加载已解压的扩展程序**，选择本项目的 `src/` 目录（或执行 `npm run build` 后使用 `dist/` 中的安装包）。

## 构建与测试

```bash
# 安装测试依赖（仅运行端到端测试时需要）
npm install

# 打包输出到 dist/（生成已解压目录、.zip 和签名 .crx）
npm run build

# 在本地 Chrome / Edge 上运行端到端测试
npm run test:chrome
npm run test:edge
```
