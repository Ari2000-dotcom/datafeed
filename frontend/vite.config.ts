import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

// The app talks to its own address (/ws, /history) and Vite passes both to a MarketHub hub.
// Default is the VPS hub; HUB=http://127.0.0.1:8080 points it at one on this PC.
// Open with ?demo to run on generated data instead (no hub needed).
const hub = process.env.HUB ?? "https://alphahedgedesk.duckdns.org"

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 5175,
    proxy: {
      // The hub lets browsers open /ws only from its own site, so the origin is set to it.
      "/ws": { target: hub.replace(/^http/, "ws"), ws: true, changeOrigin: true, headers: { origin: hub } },
      "/history": { target: hub, changeOrigin: true },
    },
  },
})
