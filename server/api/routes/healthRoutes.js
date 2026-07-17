const express = require("express");

function createHealthRouter({ mode = process.env.NODE_ENV || "development" } = {}) {
  const router = express.Router();

  router.get("/live", (_req, res) => {
    res.json({ status: "ok", service: "avalanche-whale-tracker", mode });
  });

  router.get("/ready", (_req, res) => {
    res.json({
      status: "ready",
      service: "avalanche-whale-tracker",
      mode,
      intelligenceSource: "legacy-compatibility",
      targetStorage: process.env.DATABASE_URL ? "configured-not-active" : "not-configured",
    });
  });

  return router;
}

module.exports = { createHealthRouter };
