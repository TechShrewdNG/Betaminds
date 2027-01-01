import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      // Next's Server Actions reject a request whose Origin header doesn't
      // match the host it expects, as a CSRF guard — on Vercel that host is
      // inferred correctly, but behind Coolify's reverse proxy it isn't by
      // default, so every admin "Save" (a Server Action) failed outright.
      // Add any other domain the admin is reached through here too (a
      // custom domain, Coolify's internal one, etc).
      allowedOrigins: ["xrahstsqng3noqw4sqzvufby.161.97.185.18.sslip.io"],
    },
  },
  images: {
    remotePatterns: [
      // Placeholder photography from the design handoff. Every one of these is a
      // stand-in — see design_handoff_betaminds_site/README.md. Swap for real
      // Betaminds assets (uploaded through /admin/media) at the same crops.
      { protocol: "https", hostname: "images.pexels.com" },
    ],
  },
  async redirects() {
    return [
      { source: "/portfolio", destination: "/projects", permanent: true },
      {
        source: "/portfolio/:slug*",
        destination: "/projects/:slug*",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
