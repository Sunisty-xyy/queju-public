# 雀牌传说美术资源

本目录只保留当前局内、复盘、房间、大厅和结算使用的资源。已退役的背景、旧版 UI、被 WebP 替代的 PNG 和重复副本已清理，不应再放回此目录。

## 当前目录

| 目录 | 内容 |
| --- | --- |
| `tiles/` | 34 张标准牌面、3 张赤五、牌背和牌背预设 |
| `backgrounds/` | 启动页、主页和房间背景 |
| `tables/` | 可扩展的个人桌面资源：翡翠经典、云间猫 |
| `center/` | 三种桌心配色 |
| `avatars/` | 东南西北座次头像 |
| `ui/` | 共享界面资源和异常提示 |
| `ui/themes/wa/` | 暗金和风主题槽位 |
| `ui/themes/cat/` | 粉蓝猫爪主题槽位 |
| `ui/rank-badges/` | 段位与荣誉徽章 |
| `effects/` | 当前高亮、光带和手部动作贴图 |
| `docs/` | 资源清单与接入说明 |
| `shaders/` | 可选 Cocos 着色器示例 |

## 牌面命名

```text
man_1 ... man_9        万子
pin_1 ... pin_9        筒子
sou_1 ... sou_9        索子
east south west north  东南西北
red green white        中发白
man_5_red / pin_5_red / sou_5_red  赤五
tile_back              牌背
```

## 线上引用

应用从 `public/assets/art/` 读取资源。根目录的 `assets/art/` 是源资源，`npm run build` 会同步到 `public/` 和 standalone 构建目录。

局内与复盘使用统一 GLB 牌体，牌面图集和牌背只加载一次。`tiles/*.png` 保留给 2D 预览、结算牌型、金手指和透明点击命中层，不作为 3D 牌体贴图。

两套主题按 `ui/themes/manifest.json` 的 slot 名对齐。新增或替换主题资源时必须更新该清单，不能只往目录里丢文件。

新增桌面时，把方图放入 `tables/`，再运行：

```powershell
python scripts/import-table-surface.py <源图片> assets/art/tables/<文件名>.png
```

资源清单由以下命令重建：

```powershell
node scripts/rebuild-art-manifest.mjs
```

清单会记录 PNG、JPEG 和 WebP 的尺寸、文件大小和分类。`npm run build` 前应先重建清单。

牌面图案来自 MIT 授权的 [riichi-mahjong-tiles](https://github.com/SakaiTaka23/riichi-mahjong-tiles)，许可信息见 `THIRD_PARTY_NOTICES.md`。
