require("dotenv").config({ quiet: true });
const express = require("express");
const path = require("path");
const { createApplication } = require("./server/app");
const { loadRuntimeConfig } = require("./server/config/runtimeConfig");

const config = loadRuntimeConfig();
const app = createApplication({ mode: config.nodeEnv });
const port = config.port;
const isProduction = config.nodeEnv === "production";
const distPath = path.join(__dirname, "dist");

async function start() {
  if (isProduction) {
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  } else {
    const { createServer } = await import("vite");
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: "spa",
    });

    app.use(vite.middlewares);
  }

  const server = app.listen(port, () => {
    console.log(`Avalanche Whale Tracker running on http://localhost:${port}`);
  });

  const shutdown = (signal) => {
    server.close(() => {
      console.log(`Avalanche Whale Tracker stopped (${signal})`);
      process.exit(0);
    });
  };
  process.once("SIGINT", () => shutdown("SIGINT"));
  process.once("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch((error) => {
  console.error("Failed to start Avalanche Whale Tracker:", error);
  process.exit(1);
});
