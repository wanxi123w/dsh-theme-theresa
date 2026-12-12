# 素材来源与授权（重要）

本包的图像素材派生自**本地收集的明日方舟官方美术 / 同人图**，仅供作者个人本地主题使用。
《明日方舟》角色与美术版权归 **Hypergryph / Studio Montagne** 所有；同人图版权归各自作者。

## 当前打包的素材

| 文件 | 来源 | 处理 | 可再分发？ |
|---|---|---|---|
| `Background/day.webp` | `素材/主页白天背景图片.jpg` | 2560×1440、WebP q88，由 Host 路由 `/theresa/background/day.webp` 出图（v2 起不再 base64 内联，画质给满） | ❌ 否 |
| `Background/sidebar-figure.webp` | `素材/特蕾西娅立绘.png`（透明底） | 按 alpha 边界裁切、洗掉外围淡灰笔触 → 480×953、q86，130 KB；侧栏底部对齐，可被用户上传的图替换 | ❌ 否 |
| `assets/crown.svg` | `素材/黑王冠.png`（173×136 alpha 切图） | 程序化描摹成 126 点矢量剪影（`fill-rule="evenodd"`），由 `build_client.py` 内联进 `lib/client.js`，作为侧栏 / 欢迎页徽记 | ❌ 否（派生自官方素材） |
| `assets/icon.svg` | 同一描摹结果 + 本项目自绘的象牙底板 / 金环 / 琥珀晶体 | 矢量，2.8 KB | ❌ 否（徽记部分派生） |
| `Background/opening.mp4` | 作者**自己录制的游戏内片段**（`D:\成品\opening.mp4`，剪辑后导出 H.264 CRF 16） | 源片 2560×1440 / 60fps / 80 Mbps / 18.7s / AAC 44.1k → 转码为 2560×1440 / 30fps / CRF 23 / **AAC 192k 48kHz 立体声** / 响度 -14.7 LUFS / 峰值 -1.2 dBTP / faststart，21.2 MB。**保留音轨**：0.3.5 起开屏会先尝试带声播放 | ❌ 否（游戏画面版权归鹰角，仅本地个人使用） |
| `Background/opening-poster.webp` | 上面这版，取 0.2s 处一帧 | 1920px、WebP q84，110 KB，避免视频就绪前黑闪 | ❌ 否 |
| `素材/opening-bilibili-旧版.mp4` | 早先从 B 站下载的 11.3 MB 版本（已无音轨、清晰度偏低） | 换新版时留档，可直接删除 | ❌ 否 |
| `Background/signature-{cn,en}-{ink,gold}.png` | `素材/特蕾西娅艺术签名中文.png`、`…英文.png`（2496×1664、白底无 alpha、右下角带「豆包AI生成」水印） | 按亮度定框裁掉水印与纸边 → 把「墨」与「金」拆成两层 **alpha 蒙版**（白 RGB + alpha，供 CSS `mask` 上色，明暗共用一份）→ 900px 宽，四个文件合计 164 KB | ❌ 否（AI 生成图，再分发/商用需自行确认） |

**结论：这些文件都不能随开源包分发。** 能分发的只有代码本身。

## 想开源时怎么处理

1. 替换 `Background/day.webp` / `Background/sidebar-figure.webp`：换成同人作者授权的图、已购买素材、或自制插画。
   开屏同理：`opening.mp4` 与 `opening-poster.webp` 要么取得片源作者授权，要么换一段自己拍的 / 授权的动画；
   没有开屏文件时插件自动跳过开屏（设置页会提示"没有找到开屏视频"）。
2. 替换 `assets/crown.svg`：找一张可再分发的王冠图（自己画 / 授权 / CC0），命名为 `素材/黑王冠.png` 后重跑
   `python tools/trace_crown.py`，再跑 `make_icon.py` 与 `build_client.py` —— 徽记、图标、内联路径会一起更新。
3. 或者只保留"颜色 + 花瓣"：删掉 `lib/client.js` 里 `sidebar.brand.mark` 与 `conversation.hero.brand.mark`
   两处 `ctx.slots.inject`，并清空 `Background/`（没有背景图时插件回落到自绘的象牙白 / 墨紫渐变底）。
   这样就完全原创、可自由分发。
4. 在仓库 README 保留本节，写明每张图的作者与授权方式。

## 建议的目录约定

```
素材/                                   ← 官方图 / 同人图原图，.gitignore 掉，永不上传
packages/theme-theresa/Background/      ← 背景图（目前不可再分发）
packages/theme-theresa/assets/          ← 王冠描摹与图标（同样派生自官方素材）
```

`.gitignore` 已包含 `素材/` 与 `packages/theme-theresa/Background/*`。

## 重建流程

```
python tools/trace_crown.py        # 黑王冠.png → assets/crown.svg + 尺寸预览
python tools/make_icon.py          # crown.svg → assets/icon.svg
python tools/prepare_signature.py  # 两张艺术签名 → 四个 alpha 蒙版 + 处理日志
python tools/preview_signature.py  # 浅底/深底各拼一次，肉眼确认抠图干净
python tools/build_client.py       # 王冠路径内联 → lib/client.js
node --check packages/theme-theresa/lib/client.js

# 重出背景图（Windows 下用 $env:PLATE_DIR 等设置同名变量）
PLATE_DIR=packages/theme-theresa/Background PLATE_Q_LIGHT=88 PLATE_Q_DARK=86 \
  python tools/prepare_assets.py

# 重出开屏（源片是作者自己录的 D:\成品\opening.mp4：
#   2560×1440 / 60fps / 80Mbps / 18.7s / AAC 44.1k。
#   注意 **不要加 -an**：0.3.5 起开屏会先尝试带声播放，去掉音轨就永远没声音了）
ffmpeg -y -i "D:/成品/opening.mp4" \
  -vf "fps=30,scale=2560:1440:flags=lanczos" \
  -c:v libx264 -preset medium -crf 23 -pix_fmt yuv420p -profile:v high -level 4.1 \
  -c:a aac -b:a 192k -ar 48000 -ac 2 -af "loudnorm=I=-16:TP=-1.0:LRA=11" \
  -movflags +faststart \
  packages/theme-theresa/Background/opening.mp4
ffmpeg -y -ss 0.2 -i packages/theme-theresa/Background/opening.mp4 -frames:v 1 \
  -vf "scale=1920:-2" -c:v libwebp -quality 84 \
  packages/theme-theresa/Background/opening-poster.webp
```

> `loudnorm` 单遍会把整体响度落在 -15 ~ -14 LUFS 左右（目标 -16），对开屏来说正好：
> 比正文媒体响一点，又不会顶到 0 dB。实测输出 -14.7 LUFS / 峰值 -1.2 dBTP。

`-an` 去音轨是关键：带声音的视频会被浏览器拦掉自动播放。`+faststart` 把索引挪到文件头，首帧立刻出。
