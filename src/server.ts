import { createApp } from "./app.ts";
import { startSimulator } from "./commerce.ts";

const port = Number(process.env.PORT ?? 3000);
createApp().listen(port, () => console.log(`Twiggy Genie on http://localhost:${port}  (MCP: /mcp)`));
startSimulator();
