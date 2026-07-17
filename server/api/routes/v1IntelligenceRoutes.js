const express = require("express");
const { LegacyIntelligenceAdapter } = require("../../compatibility/legacyIntelligenceAdapter");
const { assertIntelligenceResponse } = require("../schemas/intelligenceResponse");

function createV1IntelligenceRouter({ adapter = new LegacyIntelligenceAdapter() } = {}) {
  const router = express.Router();

  router.get("/intelligence", async (req, res) => {
    try {
      const payload = assertIntelligenceResponse(await adapter.getIntelligence(req.query.timeframe));
      res.json(payload);
    } catch (error) {
      res.status(502).json({
        success: false,
        error: "Unable to load V1 intelligence",
        detail: error.message,
        updatedAt: new Date().toISOString(),
      });
    }
  });

  router.get("/activity", async (_req, res) => {
    try {
      res.json(await adapter.getActivity());
    } catch (error) {
      res.status(502).json({
        success: false,
        error: "Unable to load V1 high-value activity",
        detail: error.message,
        updatedAt: new Date().toISOString(),
      });
    }
  });

  router.get("/holders", async (req, res) => {
    try {
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 50));
      const payload = assertIntelligenceResponse(await adapter.getIntelligence("30d"));
      res.json({
        success: true,
        apiVersion: "v1",
        source: payload.source,
        updatedAt: payload.updatedAt,
        holders: payload.topAvaxHolders.slice(0, limit),
      });
    } catch (error) {
      res.status(502).json({ success: false, error: "Unable to load V1 holders", detail: error.message });
    }
  });

  router.get("/native-whales", async (_req, res) => {
    try {
      const payload = assertIntelligenceResponse(await adapter.getIntelligence("30d"));
      res.json({
        success: true,
        apiVersion: "v1",
        source: payload.source,
        updatedAt: payload.updatedAt,
        nativeWhales: payload.nativeAvaxWhales,
      });
    } catch (error) {
      res.status(502).json({ success: false, error: "Unable to load V1 native whales", detail: error.message });
    }
  });

  router.get("/market/avax", async (_req, res) => {
    try {
      const payload = assertIntelligenceResponse(await adapter.getIntelligence("24h"));
      res.json({
        success: true,
        apiVersion: "v1",
        source: payload.source,
        updatedAt: payload.updatedAt,
        price: payload.price,
      });
    } catch (error) {
      res.status(502).json({ success: false, error: "Unable to load AVAX market data", detail: error.message });
    }
  });

  return router;
}

module.exports = { createV1IntelligenceRouter };
