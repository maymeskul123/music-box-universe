// Cloudflare Pages catch-all proxy for the Go API on Render.
export const onRequest = async ({
  request,
  env,
}: {
  request: Request
  env: { INTERNAL_PROXY_SECRET?: string }
}) => {
  if (!env.INTERNAL_PROXY_SECRET) {
    return new Response("Proxy is not configured", { status: 500 })
  }

  const target = new URL(request.url)
  target.protocol = "https:"
  target.hostname = "music-box-api-6ebd.onrender.com"
  target.port = ""

  const proxyRequest = new Request(target.toString(), request)
  proxyRequest.headers.set(
    "X-Internal-Proxy-Secret",
    env.INTERNAL_PROXY_SECRET,
  )

  return fetch(proxyRequest)
}
