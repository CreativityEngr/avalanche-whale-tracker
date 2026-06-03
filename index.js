require("dotenv").config({ quiet: true });
const path = require("path");
const express = require("express");
const whaleRoutes = require("./server/routes/whaleRoutes");

const app = express();
const port = process.env.PORT || 3000;
const isProduction = process.env.NODE_ENV === "production";
const distPath = path.join(__dirname, "dist");

app.use(express.json());

app.get("/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "avalanche-whale-tracker",
    mode: isProduction ? "production" : "development",
  });
});

app.use("/api/whales", whaleRoutes);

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

  app.listen(port, () => {
    console.log(`Avalanche Whale Tracker running on http://localhost:${port}`);
  });
}

start().catch((error) => {
  console.error("Failed to start Avalanche Whale Tracker:", error);
  process.exit(1);
});
