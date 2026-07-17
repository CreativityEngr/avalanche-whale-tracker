const express = require("express");
const whaleRoutes = require("./routes/whaleRoutes");
const { createHealthRouter } = require("./api/routes/healthRoutes");
const { createV1IntelligenceRouter } = require("./api/routes/v1IntelligenceRoutes");

function createApplication({ mode = process.env.NODE_ENV || "development" } = {}) {
  const app = express();

  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", service: "avalanche-whale-tracker", mode });
  });
  app.use("/health", createHealthRouter({ mode }));

  app.use("/api/whales", whaleRoutes);
  app.use("/api/v1", createV1IntelligenceRouter());

  return app;
}

module.exports = { createApplication };
