// Cloudflare Pages catch-all proxy for the Go API on Render.
export const onRequest = async ({ request }: { request: Request }) => {
  const target = new URL(request.url)
  target.protocol = "https:"
  target.hostname = "music-box-api-6ebd.onrender.com"
  target.port = ""

  return fetch(new Request(target.toString(), request))
}
