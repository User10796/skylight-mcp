// Vercel function: forwards every request to the compiled MCP HTTP handler.
// Build first (`npm run build`); vercel.json routes /mcp/<token> here.
import { handleMcpRequest } from "../dist/http.js";

export const GET = handleMcpRequest;
export const POST = handleMcpRequest;
export const DELETE = handleMcpRequest;
