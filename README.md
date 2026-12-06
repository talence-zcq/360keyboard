# 360keyboard

微信小程序，用来预览机械键盘的配件搭配。用户分别上传套件、键帽和轴体照片，默认生成套件＋键帽的整机效果图，也可以生成去掉键帽、露出已装轴体的效果图。

| 模式 | 必需照片 | 结果 |
| --- | --- | --- |
| 套件＋键帽 | 套件、键帽。轴体可选 | 装好键帽的整机外观 |
| 套件＋轴体 | 套件、轴体 | 安装轴体后的裸轴视图 |
| 360° 模型 | 无需照片 | 可拖动旋转、双指缩放、切换配色和查看裸轴的通用 65% 键盘 |

## 本地运行

1. 安装 Node.js（最低 18.17），在仓库根目录启动后端。

   ```powershell
   node backend/server.mjs
   ```

2. 用微信开发者工具导入仓库根目录。项目预设为 `touristappid`，本地 API 地址为 `http://127.0.0.1:8787`。如工具拦截本地请求，在「详情 → 本地设置」启用跳过合法域名和证书校验，仅用于开发调试。手机真机联调请改用手机可访问的 HTTPS 服务，并使用自己的小程序 AppID。 [微信开发者工具下载](https://developers.weixin.qq.com/miniprogram/dev/devtools/download.html)
3. 选择模式，上传对应部件的测试照片。格式支持 JPG、PNG、WebP，每张最多 4 MB。未配置图像服务密钥时，后端返回两张明确标为「演示样图」的固定图片。可直接打开 360° 页面体验模型交互。

## 用上传照片实际出图

配置其一后重启后端。下列环境变量只在服务端设置，密钥字段的值由部署环境注入。

| 图像服务 | 密钥变量 | 可选模型覆盖 |
| --- | --- | --- |
| 火山方舟 Seedream | `ARK_API_KEY` | `ARK_IMAGE_MODEL`，默认 `doubao-seedream-5-5-261028` |
| OpenAI Images | `OPENAI_API_KEY` | `OPENAI_IMAGE_MODEL`，默认 `gpt-image-2` |

同时配置时优先使用火山方舟。中国大陆部署可选用火山方舟，并在账户中开通对应模型。OpenAI Images 适用于其 API 支持地区。兼容 OpenAI 多参考图编辑协议的服务可用 `OPENAI_BASE_URL` 指定 API 基础地址。 [火山方舟图片生成 API](https://console.volcengine.com/ark/region%3Acn-beijing/docs/image-generation-api) · [OpenAI 图像生成](https://developers.openai.com/api/docs/guides/image-generation) · [OpenAI API 支持地区](https://developers.openai.com/api/docs/supported-countries)

## SKILL 和运行流程

可复用的 [SKILL.md](skills/keyboard-compositor/SKILL.md) 定义了参考图顺序、两种生成模式和结果核对项。服务端直接加载其中的提示词文件，保证小程序和在 Codex 中使用该 SKILL 时共用搭配规则。

```text
小程序选择图片 → POST /api/render 创建任务
             → 后端按 SKILL 规则提交多张参考图
             → GET /api/jobs/:id 查询状态 → 下载并预览结果
```

任务在内存中异步执行，客户端轮询结果。已完成任务及结果最长保留 15 分钟，进程重启会清空。本地 API 默认绑定 `127.0.0.1:8787`，可通过 `HOST` 和 `PORT` 配置监听地址。

这里的 SKILL 用于小程序内的搭配工作流。若需要用户在微信 AI 对话中直接发照片并调用搭配功能，可在同一后端上增加微信 AI 开发模式的原子接口和微信版本的 SKILL，并按 AppID 走评测和提审。 [微信小程序 AI 开发模式](https://developers.weixin.qq.com/miniprogram/dev/ai/guide.html)

## 商品级 360° 预览

当前 360° 页面渲染内置的通用模型，用户照片用于生成 2D 搭配图。接入真实商品时，为套件 SKU 准备 GLB 或 glTF 模型及按键布局、键位尺寸和安装坐标，为键帽和轴体 SKU 准备匹配的几何、材质及字符纹理。客户选定 SKU 后，按布局组装渲染，才能稳定还原侧面、底部和字符正反方向。只有照片的商品可先提供效果图。 [微信 XR-FRAME 文档](https://developers.weixin.qq.com/miniprogram/dev/framework/xr-frame/)

## 对外发布

实际服务配置在 `miniprogram/config.js`。正式版用 HTTPS 公网地址，向微信登记 `request` 和 `downloadFile` 合法域名，配置图片选择所需的隐私保护指引并核对实际 AppID 对应的 AI 生图类目。开放客户前，在出图接口增加微信登录校验、任务归属和额度限制，并使用持久化队列和私有图片存储。 [微信网络文档](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/network.html) · [微信小程序隐私保护指引](https://developers.weixin.qq.com/miniprogram/dev/framework/user-privacy/) · [云开发类目资质说明](https://docs.cloudbase.net/ai/release/algorithm-filing)

## 运行测试

```powershell
npm.cmd --prefix backend test
```

测试覆盖两种搭配的演示图片、上传校验和实际服务协议的模拟请求。使用自己的 AppID、图像服务账户和商品样图完成真机验收。
