#!/usr/bin/env node
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
} from "@modelcontextprotocol/sdk/types.js";
import * as mysql from "mysql2/promise";

/** 允许的结果行数上限，避免一次查询返回过多数据。 */
const MAX_ROWS = 50;

interface DatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

/** 从环境变量读取数据库配置（MYSQL_HOST/MYSQL_USER/MYSQL_PASSWORD/MYSQL_DATABASE/MYSQL_PORT）。 */
function loadConfig(): DatabaseConfig {
  const host = process.env.MYSQL_HOST;
  const user = process.env.MYSQL_USER;
  const password = process.env.MYSQL_PASSWORD;
  const database = process.env.MYSQL_DATABASE;

  if (!host || !user || password === undefined || !database) {
    throw new Error(
      "缺少数据库配置：请设置环境变量 MYSQL_HOST、MYSQL_USER、MYSQL_PASSWORD、MYSQL_DATABASE（可选 MYSQL_PORT，默认 3306）"
    );
  }

  return {
    host,
    user,
    password,
    database,
    port: Number(process.env.MYSQL_PORT ?? 3306),
  };
}

class MikuMallServer {
  private server: Server;
  private config: DatabaseConfig;
  private connection: mysql.Connection | null = null;

  constructor() {
    this.config = loadConfig();

    this.server = new Server(
      { name: "mcp-miku-mall", version: "0.1.0" },
      { capabilities: { tools: {} } }
    );

    this.setupToolHandlers();

    this.server.onerror = (error: unknown) => console.error("[MCP Error]", error);
    process.on("SIGINT", async () => {
      await this.cleanup();
      process.exit(0);
    });
  }

  private async cleanup() {
    if (this.connection) {
      await this.connection.end();
      this.connection = null;
    }
    await this.server.close();
  }

  /** 惰性建立并复用 MySQL 连接。 */
  private async ensureConnection(): Promise<mysql.Connection> {
    if (!this.connection) {
      this.connection = await mysql.createConnection(this.config);
    }
    return this.connection;
  }

  /** 统一执行只读 SELECT，返回行数据。 */
  private async queryRows<T extends mysql.RowDataPacket[]>(
    sql: string,
    params: unknown[]
  ): Promise<T> {
    const conn = await this.ensureConnection();
    const [rows] = await conn.query<T>(sql, params);
    return rows;
  }

  private setupToolHandlers() {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: [
        {
          name: "search_items",
          description: "按名称关键词搜索商品（缺省关键词则返回全部商品），返回商品 ID、名称、价格、库存。",
          inputSchema: {
            type: "object",
            properties: {
              keyword: { type: "string", description: "商品名称关键词（可选）" },
              limit: { type: "number", description: "返回条数上限（1-50，默认 10）" },
            },
          },
        },
        {
          name: "get_item",
          description: "根据商品 ID 查询单个商品详情（名称、价格、库存、时间）。",
          inputSchema: {
            type: "object",
            properties: {
              item_id: { type: "number", description: "商品 ID" },
            },
            required: ["item_id"],
          },
        },
        {
          name: "get_order",
          description: "根据订单 ID 查询订单详情，包含订单项（商品名、单价、数量）与状态。",
          inputSchema: {
            type: "object",
            properties: {
              order_id: { type: "number", description: "订单 ID" },
            },
            required: ["order_id"],
          },
        },
        {
          name: "list_user_orders",
          description: "查询某个用户的订单列表，可按状态过滤（PENDING / PAID / SHIPPED / COMPLETED / CANCELLED）。",
          inputSchema: {
            type: "object",
            properties: {
              user_id: { type: "number", description: "用户 ID" },
              status: { type: "string", description: "订单状态过滤（可选）" },
              limit: { type: "number", description: "返回条数上限（1-50，默认 10）" },
            },
            required: ["user_id"],
          },
        },
        {
          name: "get_payment",
          description: "根据订单 ID 查询该订单的支付记录（金额、方式、状态、交易号）。",
          inputSchema: {
            type: "object",
            properties: {
              order_id: { type: "number", description: "订单 ID" },
            },
            required: ["order_id"],
          },
        },
      ],
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request) => {
      const { name, arguments: args } = request.params;

      switch (name) {
        case "search_items":
          return this.handleSearchItems(args);
        case "get_item":
          return this.handleGetItem(args);
        case "get_order":
          return this.handleGetOrder(args);
        case "list_user_orders":
          return this.handleListUserOrders(args);
        case "get_payment":
          return this.handleGetPayment(args);
        default:
          throw new McpError(ErrorCode.MethodNotFound, `未知工具: ${name}`);
      }
    });
  }

  private textResult(data: unknown) {
    return {
      content: [
        {
          type: "text" as const,
          text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
        },
      ],
    };
  }

  private parseIntArg(value: unknown, field: string, required: boolean): number | undefined {
    if (value === undefined || value === null) {
      if (required) {
        throw new McpError(ErrorCode.InvalidParams, `缺少必填参数: ${field}`);
      }
      return undefined;
    }
    const n = Number(value);
    if (!Number.isInteger(n)) {
      throw new McpError(ErrorCode.InvalidParams, `参数 ${field} 必须是整数`);
    }
    return n;
  }

  private async handleSearchItems(args: any) {
    const keyword = typeof args?.keyword === "string" && args.keyword.trim() ? args.keyword.trim() : null;
    const limit = Math.min(Math.max(this.parseIntArg(args?.limit, "limit", false) ?? 10, 1), MAX_ROWS);

    try {
      const rows = await this.queryRows<mysql.RowDataPacket[]>(
        "SELECT id, name, price, stock, create_time, update_time FROM items WHERE (? IS NULL OR name LIKE ?) ORDER BY id LIMIT ?",
        [keyword, keyword ? `%${keyword}%` : null, limit]
      );
      return this.textResult(rows);
    } catch (error) {
      throw new McpError(ErrorCode.InternalError, `查询商品失败: ${(error as Error).message}`);
    }
  }

  private async handleGetItem(args: any) {
    const itemId = this.parseIntArg(args?.item_id, "item_id", true)!;
    try {
      const rows = await this.queryRows<mysql.RowDataPacket[]>(
        "SELECT id, name, price, stock, create_time, update_time FROM items WHERE id = ?",
        [itemId]
      );
      if (rows.length === 0) {
        return this.textResult(`未找到商品 ID=${itemId}`);
      }
      return this.textResult(rows[0]);
    } catch (error) {
      throw new McpError(ErrorCode.InternalError, `查询商品失败: ${(error as Error).message}`);
    }
  }

  private async handleGetOrder(args: any) {
    const orderId = this.parseIntArg(args?.order_id, "order_id", true)!;
    try {
      const orders = await this.queryRows<mysql.RowDataPacket[]>(
        "SELECT id, user_id, total_amount, status, create_time, update_time FROM orders WHERE id = ?",
        [orderId]
      );
      if (orders.length === 0) {
        return this.textResult(`未找到订单 ID=${orderId}`);
      }
      const items = await this.queryRows<mysql.RowDataPacket[]>(
        "SELECT item_id, item_name, item_price, quantity FROM order_items WHERE order_id = ?",
        [orderId]
      );
      return this.textResult({ ...orders[0], order_items: items });
    } catch (error) {
      throw new McpError(ErrorCode.InternalError, `查询订单失败: ${(error as Error).message}`);
    }
  }

  private async handleListUserOrders(args: any) {
    const userId = this.parseIntArg(args?.user_id, "user_id", true)!;
    const status = typeof args?.status === "string" && args.status.trim() ? args.status.trim() : null;
    const limit = Math.min(Math.max(this.parseIntArg(args?.limit, "limit", false) ?? 10, 1), MAX_ROWS);

    try {
      const rows = await this.queryRows<mysql.RowDataPacket[]>(
        "SELECT id, user_id, total_amount, status, create_time, update_time FROM orders WHERE user_id = ? AND (? IS NULL OR status = ?) ORDER BY id DESC LIMIT ?",
        [userId, status, status, limit]
      );
      return this.textResult(rows);
    } catch (error) {
      throw new McpError(ErrorCode.InternalError, `查询用户订单失败: ${(error as Error).message}`);
    }
  }

  private async handleGetPayment(args: any) {
    const orderId = this.parseIntArg(args?.order_id, "order_id", true)!;
    try {
      const rows = await this.queryRows<mysql.RowDataPacket[]>(
        "SELECT id, order_id, amount, status, payment_method, transaction_id, create_time FROM payments WHERE order_id = ?",
        [orderId]
      );
      if (rows.length === 0) {
        return this.textResult(`订单 ID=${orderId} 没有支付记录`);
      }
      return this.textResult(rows[0]);
    } catch (error) {
      throw new McpError(ErrorCode.InternalError, `查询支付记录失败: ${(error as Error).message}`);
    }
  }

  async run() {
    const transport = new StdioServerTransport();
    await this.server.connect(transport);
    console.error("mcp-miku-mall server running on stdio");
  }
}

const server = new MikuMallServer();
server.run().catch((error) => {
  console.error("Failed to start mcp-miku-mall:", error instanceof Error ? error.message : error);
  process.exit(1);
});
