# 雀牌传说公网独立版

这份目录是从原版完整复制出来的独立项目。原版目录没有改动。

目标只有一个：让公司外的人能打开一个公网地址，注册独立账号、登录、创建或加入房间，并和好友联机打原来的日麻。

## 现在的网络结构

原版实际使用 HTTP 轮询和主机权威快照，没有 WebSocket。公开版保留原有麻将引擎、动作校验、AI、番型、回放和房间逻辑，并增加两条通道：

- HTTP：登录、创建/加入房间、出牌、鸣牌、立直、聊天等动作仍交给原引擎判定。
- WebSocket：`/ws` 推送同桌最新房间快照；客户端断线时继续使用原来的 HTTP 轮询兜底。

WebSocket 的 token 通过 `Sec-WebSocket-Protocol` 请求头携带，不放进 URL。浏览器 WebSocket 不支持自定义 `Authorization` 头，所以这是浏览器端可用且不暴露在查询字符串里的方式。非浏览器客户端也可以使用 `Authorization: Bearer <token>`。

WebSocket 消息示例：

```json
{
  "type": "subscribe",
  "roomId": "r_xxx"
}
```

```json
{
  "type": "action",
  "requestId": "local-1",
  "roomId": "r_xxx",
  "data": {
    "type": "chat",
    "text": "大家好"
  }
}
```

服务端返回 `ready`、`subscribed`、`snapshot`、`action-result` 和 `error`。

## 账号安全

- 用户名大小写不敏感，但显示时保留用户输入的大小写。
- 用户名唯一，重复注册返回 `409 USERNAME_TAKEN`。
- 密码使用 bcrypt，12 轮哈希，服务端不保存明文。
- 登录返回随机会话 token；数据库只保存 token 的 SHA-256 哈希。
- 同一个账号只保留一个有效会话，后登录设备会替换旧设备。
- 新项目不读取 `x-aioa-site-user-*`，不调用钉钉 JSAPI，不依赖公司内网登录。

## 本地运行

```bash
npm ci
npm run sync:public
npm start
```

打开 `http://127.0.0.1:8080/`。健康检查：

```bash
curl http://127.0.0.1:8080/health
```

默认账号存储为 `data/accounts.json`，适合本机测试。不要把这个文件提交到公开仓库。

## 免费公网部署：Render

Render 免费 Web Service 会休眠 15 分钟；房间正在联机时，HTTP/WS 活动会保持进程活跃。免费实例没有持久磁盘，因此：

- 账号和会话建议放在免费 Upstash Redis，部署后重启不会丢账号。
- 房间和回放使用的原版 SQLite 会放在 `/tmp`，服务重启或重新部署后可能丢失；正在进行的对局在进程运行期间正常。
- 如果要把回放和房间也永久保存，需要给 Render 加持久磁盘（付费）或改接外部数据库。

### 1. 创建 Upstash Redis

1. 注册 Upstash，创建一个免费 Redis 数据库。
2. 复制 `UPSTASH_REDIS_REST_URL` 和 `UPSTASH_REDIS_REST_TOKEN`。
3. 不需要把 token 写进代码或提交到 Git。

### 2. 创建 Render Web Service

1. 把这个目录推送到 GitHub/GitLab 仓库。
2. 在 Render 新建 Web Service，连接仓库。
3. Runtime 选 Node。
4. Build Command 填：

```text
npm ci
```

5. Start Command 填：

```text
npm start
```

6. Health Check Path 填 `/health`。
7. 添加环境变量：

```text
NODE_VERSION=22.19.1
SITE_DATA_DIR=/tmp/queju-data
UPSTASH_REDIS_REST_URL=你的 Upstash REST URL
UPSTASH_REDIS_REST_TOKEN=你的 Upstash REST token
```

也可以直接使用目录里的 `render.yaml` 创建 Blueprint。

部署完成后，Render 会给一个类似下面的公网地址：

```text
https://queju-public.onrender.com
```

把地址发给朋友。双方打开同一个地址，注册不同用户名，创建/加入同一房间即可。

### 3. 上线验收

```bash
curl https://你的地址/health
```

返回中包含：

```json
{"ok":true,"service":"queju-public","authStorage":"redis","ws":true}
```

然后做两件真实检查：

1. 用两个浏览器窗口注册两个不同用户名。
2. 一个创建房间，另一个输入房间号加入；确认双方能看到对方，并能完成准备、开局和一次出牌。

## 为什么不把前端拆到 Cloudflare Pages

原版不是纯静态前端，麻将引擎、房间、AI、回放和 SQLite 都在 Node 服务端。Cloudflare Pages 可以托管静态文件，但不能直接运行这套 Node/SQLite 服务。拆成 Pages + Render 会多出跨域、API 基址、静态资源版本和两个域名的一致性问题，反而更容易出现“线上没反应”的情况。

当前方案让前端、HTTP API 和 WebSocket 在同一个 Render 域名下，最接近原版行为，也最适合先让外部朋友稳定玩起来。以后如果要做全球 CDN 静态加速，再把前端拆到 Cloudflare Pages，并在前端固定新的 API/WS 域名。
