const express = require("express");
const {
  getHighValueActivityIntelligence,
  getWhaleIntelligence,
  resolveTimeframe,
} = require("../services/whaleService");

const router = express.Router();

router.get("/activity", async (_req, res) => {
  try {
    const payload = await getHighValueActivityIntelligence();
    res.json(payload);
  } catch (error) {
    res.status(502).json({
      success: false,
      error: "Unable to load Avalanche high-value activity",
      detail: error.message,
      updatedAt: new Date().toISOString(),
      highValueActivity: [],
    });
  }
});

router.get("/", async (req, res) => {
  try {
    const timeframe = resolveTimeframe(req.query.timeframe);
    const payload = await getWhaleIntelligence(timeframe);
    res.json(payload);
  } catch (error) {
    res.status(502).json({
      success: false,
      error: "Unable to load Avalanche whale intelligence",
      detail: error.message,
      updatedAt: new Date().toISOString(),
      whales: [],
      chart: [],
      spotlights: [],
      marketPulse: [],
    });
  }
});

module.exports = router;
