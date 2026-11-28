# 段位与荣誉徽章

当前项目唯一采用的段位/荣誉徽章美术资源。

## 规格

- 成品统一 `1440×600` 透明 PNG，内容等比缩放并居中。
- 上下左右各留 6px；内容按 Alpha 连通区域抠形。
- `honor_que_pai`、`honor_shi_yun`、`honor_que_shen` 使用调参台手画的多边形边界，其余使用自动边界。
- 头像不挂载这些徽章。

## 使用范围

- 排行榜列表与前三名
- 玩家详情
- 个人资料
- 对局结算
- 段位与荣誉图鉴

## 文件

- `*.png`：统一切好的透明源文件。
- `crop-params.json`：调参台导出的裁切参数，可复现。
- `manifest.json`：裁切框、多边形、内容尺寸和校验值。
- `preview.png`：深色背景预览。
- 运行版与源文件同目录，为 `*.webp`；构建时会一起镜像到线上 `assets/art/ui/rank-badges/`。

## 资源键

- `rank_newbie`：新手
- `rank_veteran`：老手
- `rank_expert`：高手
- `rank_master`：大师
- `rank_grandmaster`：宗师
- `rank_legend`：传奇
- `honor_que_pai`：雀牌·传奇
- `honor_shi_yun`：时运·传奇
- `honor_que_shen`：雀神
- `honor_pai_yi`：牌艺·传奇
