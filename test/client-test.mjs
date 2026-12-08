// 本地 MCP 客户端冒烟测试：连接 dist/index.js，列出工具并调用其中几个。
// 需要本地 MySQL 演示库（springai-alibaba-agent）已导入种子数据。
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const env = {
  ...process.env,
  MYSQL_HOST: "localhost",
  MYSQL_USER: "mcp",
  MYSQL_PASSWORD: "mcp_pass_2024",
  MYSQL_DATABASE: "springai-alibaba-agent",
};

const client = new Client(
  { name: "mcp-miku-mall-test", version: "0.0.1" },
  { capabilities: {} }
);
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["./dist/index.js"],
  env: env,
  stderr: "pipe",
});
if (transport.stderr) {
  transport.stderr.on("data", (chunk) => console.error("[server]", chunk.toString().trim()));
}

await client.connect(transport);

const tools = await client.listTools();
console.log("=== 工具列表 ===");
console.log(tools.tools.map((t) => `${t.name}: ${t.description}`).join("\n"));

async function call(name, args) {
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.find((c) => c.type === "text")?.text ?? JSON.stringify(res);
  console.log(`\n=== ${name}(${JSON.stringify(args)}) ===`);
  console.log(text);
}

await call("search_items", { keyword: "笔记本" });
await call("get_item", { item_id: 1 });
await call("get_order", { order_id: 4 });
await call("list_user_orders", { user_id: 1, status: "PAID" });
await call("get_payment", { order_id: 4 });

await client.close();
console.log("\n=== 冒烟测试完成 ===");
