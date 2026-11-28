# Cocos Creator 3.x 接入说明

## 1. 纹理设置

| 资源 | Type | Packable | Premultiply Alpha | 说明 |
| --- | --- | --- | --- | --- |
| `tiles/*.png` | sprite-frame | true | false | 同一图集内保持 1px 间距，避免采样串色 |
| `ui/panel_*.png` | sprite-frame | true | false | 开启九宫格 |
| `ui/btn_*.png` | sprite-frame | true | false | 开启九宫格 |
| `avatars/*.png` | sprite-frame | true | false | 圆形透明，勿裁切 |
| `backgrounds/*.png` | texture | false | false | 背景不合图集 |

移动端压缩建议：

- Android：ETC2 RGBA
- iOS：ASTC 6×6 RGBA
- 微信小游戏：ASTC 或 ETC2，按平台支持回退
- 关闭 Mipmap（2D UI），Filter 使用 Bilinear

## 2. 九宫格边距

| 资源 | 尺寸 | Border (L, T, R, B) |
| --- | --- | --- |
| `ui/panel_main_1200x760.png` | 1200×760 | 96, 96, 96, 96 |
| `ui/panel_dialog_760x440.png` | 760×440 | 80, 80, 80, 80 |
| `ui/btn_primary.png` | 210×58 | 70, 24, 70, 24 |
| `ui/btn_gold.png` | 210×58 | 70, 24, 70, 24 |
| `ui/btn_danger.png` | 210×58 | 70, 24, 70, 24 |
| `ui/btn_ghost.png` | 210×58 | 70, 24, 70, 24 |

> 按钮资源为 2 倍采样后缩放到 210×58；若需要更大点击区，放大节点而非重新出图。

## 3. 层级建议

```
Canvas
├─ Background            (1920×1080, 适配方案 SHOW_ALL)
├─ TableLayer            (牌河、牌山、立直棒)
├─ HandLayer             (手牌 + 摸牌)
├─ OpponentLayer         (对家/上下家手牌)
├─ UILayer               (信息条、按钮、座次)
└─ FxLayer               (立直光效、和了演出)
```

牌面节点建议统一锚点 `(0.5, 0.5)`，手牌间距按 `宽度 × 1.04` 计算；摸牌单独向右偏移 `宽度 × 0.18` 并上移 `高度 × 0.04`。

## 4. Shader

`shaders/riichi_glow.effect`：

- 用于立直宣言、听牌提示。
- 参数：`glowColor` 光色、`glowWidth` 边缘宽度、`speed` 呼吸速度。
- 建议只挂到手牌与牌河高亮节点，避免整屏 Overdraw。

`shaders/tile_dissolve.effect`：

- 用于摸牌入场、和了结算。
- 参数：`dissolve` 0→1、`edgeColor`、`edgeWidth`。
- 噪声贴图使用 `effects/noise_dissolve.png`，Wrap 设为 Repeat。

## 5. 性能注意

- 38 张牌打成一张 2048×2048 图集即可，单张牌 300×400，按 8×5 排布。
- 牌背、手牌、牌河共用 SpriteFrame，DrawCall 可降到 3～5。
- 背景全屏图建议 1920×1080，低端机切 1280×720 变体。
- 立直光效避免在每张牌上单独材质实例，改用共享材质 + 顶点色区分。
