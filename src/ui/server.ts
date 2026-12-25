import type { Server } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Express } from "express";
import getPort from "get-port";
import open from "open";
import { LOOPBACK_ADDRESS, rejectForeignRequests } from "./localOnly.js";
import { createRouter } from "./router.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const uiDist = join(__dirname, "ui");

export function createApp(cwd: string): Express {
  const app = express();
  app.use(rejectForeignRequests);
  app.use(express.json());
  app.use(createRouter(cwd));
  app.use(express.static(uiDist));
  app.get("/{*path}", (_req, res) => res.sendFile(join(uiDist, "index.html")));
  return app;
}

export function listenLocally(
  app: Express,
  port: number,
  onListening: () => void,
): Server {
  return app.listen(port, LOOPBACK_ADDRESS, onListening);
}

export async function startServer(cwd: string): Promise<void> {
  const port = await getPort();

  listenLocally(createApp(cwd), port, () => {
    const url = `http://localhost:${port}`;
    console.log(`dotenvx-ui running at ${url}`);
    open(url);
  });

  process.on("SIGINT", () => {
    console.log("\ndotenvx-ui stopped.");
    process.exit(0);
  });
}
