/** @type {import('next').NextConfig} */
const nextConfig = {
  // The Docker image builds a small self-contained server (NEXT_OUTPUT=standalone, set in the Dockerfile).
  // Normal "npm run build && npm start" is unchanged.
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" } : {}),

  async headers() {
    return [
      // The browser must always re-check the service worker file, or an updated app could be stuck behind an old one
      { source: "/sw.js", headers: [{ key: "Cache-Control", value: "no-cache, no-store, must-revalidate" }] },
    ];
  },
};

export default nextConfig;
