import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  async headers() {
    return [
      {
        // Cross-origin isolation lets the model use several CPU threads.
        source: "/:path*",
        headers: [
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
          { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          // No other site may show these pages in a frame and trick someone into clicking.
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
        ],
      },
      ...["/ort/:path*", "/model/:path*", "/models3d/:path*"].map((source) => ({
        source, headers: [{ key: "Cache-Control", value: "public, max-age=604800" }],
      })),
    ];
  },
};

export default nextConfig;
