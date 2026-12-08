# mcp-miku-mall

[![npm version](https://img.shields.io/npm/v/mcp-miku-mall.svg)](https://www.npmjs.com/package/mcp-miku-mall)
[![npm downloads](https://img.shields.io/npm/dm/mcp-miku-mall.svg)](https://www.npmjs.com/package/mcp-miku-mall)

MCP（Model Context Protocol）Server：把 **Miku Mall 电商演示库**的商品 / 订单 / 支付数据以 MCP 工具形式暴露给 AI 助手。**只读**（仅执行 SELECT），配套 [spring-ai-alibaba-agent](https://github.com/chenhao6682108/spring-ai-alibaba-agent) 项目。

## 安装

```bash
npx -y mcp-miku-mall
```

或作为依赖安装：

```bash
npm install mcp-miku-mall
```

## 支持的 MCP 工具

| 工具 | 说明 |
| --- | --- |
| `search_items` | 按名称关键词搜索商品（返回 ID、名称、价格、库存） |
| `get_item` | 根据商品 ID 查询详情 |
| `get_order` | 根据订单 ID 查询订单（含订单项明细） |
| `list_user_orders` | 查询用户订单列表（可按状态过滤） |
| `get_payment` | 根据订单 ID 查询支付记录 |

## 配置

通过环境变量连接 MySQL（与 [spring-ai-alibaba-agent](https://github.com/chenhao6682108/spring-ai-alibaba-agent) 的演示库一致）：

| 变量 | 说明 |
| --- | --- |
| `MYSQL_HOST` | 数据库地址，如 `localhost` |
| `MYSQL_PORT` | 端口（可选，默认 `3306`） |
| `MYSQL_USER` | 数据库用户名（建议使用只读账号） |
| `MYSQL_PASSWORD` | 数据库密码 |
| `MYSQL_DATABASE` | 数据库名，如 `springai-alibaba-agent` |

## 使用方式

### Claude Desktop / 兼容 MCP 的客户端

```json
{
  "mcpServers": {
    "miku-mall": {
      "command": "npx",
      "args": ["-y", "mcp-miku-mall"],
      "env": {
        "MYSQL_HOST": "localhost",
        "MYSQL_USER": "mcp",
        "MYSQL_PASSWORD": "your-password",
        "MYSQL_DATABASE": "springai-alibaba-agent"
      }
    }
  }
}
```

### Spring AI（本项目演示工程）

在 `mcp-servers-config.json` 中追加：

```json
{
  "miku-mall": {
    "command": "cmd",
    "args": ["/c", "npx", "-y", "mcp-miku-mall"],
    "env": {
      "MYSQL_HOST": "localhost",
      "MYSQL_USER": "mcp",
      "MYSQL_PASSWORD": "your-password",
      "MYSQL_DATABASE": "springai-alibaba-agent"
    }
  }
}
```

> 提示：与 `@f4ww4z/mcp-mysql-server` 不同，本 Server 的工具是**业务级**（商品/订单/支付），模型无需自己拼 SQL；且只读，适合演示与受限环境。

## 本地开发

```bash
npm install
npm run build
node test/client-test.mjs   # 需要本地 MySQL 演示库
```
