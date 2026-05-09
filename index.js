const express = require("express");
const path = require("path");

const app = express();
const port = process.env.PORT || 4173;
const distPath = path.join(__dirname, "dist");

app.use(express.static(distPath));

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    service: "avalanche-whale-tracker",
  });
});

app.get("*", (req, res) => {
  res.sendFile(path.join(distPath, "index.html"));
});

app.listen(port, () => {
  console.log(`Avalanche Whale Tracker running on http://localhost:${port}`);
});
