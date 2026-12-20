/** Static export for Cloudflare Pages (free). API URLs come from NEXT_PUBLIC_* env at build time. */
const nextConfig = { output: "export", trailingSlash: true, images: { unoptimized: true }, reactStrictMode: true };
export default nextConfig;
