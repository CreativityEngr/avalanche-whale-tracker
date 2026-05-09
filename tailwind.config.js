/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./index.html", "./src/**/*.{js,jsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "#050816",
          900: "#0B1120",
          800: "#111827",
        },
        avax: {
          red: "#E84142",
          glow: "rgba(232, 65, 66, 0.36)",
        },
        slatecopy: {
          primary: "#F8FAFC",
          muted: "#94A3B8",
        },
      },
      fontFamily: {
        sans: ["Inter", "Geist", "Satoshi", "ui-sans-serif", "system-ui"],
      },
      boxShadow: {
        glow: "0 0 80px rgba(232, 65, 66, 0.16)",
        glass: "0 24px 80px rgba(0, 0, 0, 0.32)",
      },
      backgroundImage: {
        "radial-red": "radial-gradient(circle at 50% 0%, rgba(232,65,66,0.24), transparent 34%)",
        "cinematic-grid":
          "linear-gradient(rgba(248,250,252,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(248,250,252,0.035) 1px, transparent 1px)",
      },
    },
  },
  plugins: [],
};
