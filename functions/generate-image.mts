// POST /api/generate-image
// Generates an image with Cloudflare Workers AI (FLUX.1 [schnell]).
// The Cloudflare API token is only read here, on the server, and is never sent to the browser.

const MODEL = '@cf/black-forest-labs/flux-1-schnell'
const MAX_PROMPT_LENGTH = 2048 // model limit
const DEFAULT_STEPS = 4
const MAX_STEPS = 8 // model limit

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

export default async (req: Request) => {
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed. Use POST.' }, 405)
  }

  const apiToken = Netlify.env.get('CLOUDFLARE_API_TOKEN')
  const accountId = Netlify.env.get('CLOUDFLARE_ACCOUNT_ID')
  if (!apiToken || !accountId) {
    console.error('Missing CLOUDFLARE_API_TOKEN or CLOUDFLARE_ACCOUNT_ID')
    return json({ error: 'Image generation is not configured on the server.' }, 500)
  }

  let body: { prompt?: unknown; style?: unknown; steps?: unknown; seed?: unknown }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Request body must be valid JSON.' }, 400)
  }

  const basePrompt = typeof body.prompt === 'string' ? body.prompt.trim() : ''
  if (!basePrompt) {
    return json({ error: 'A "prompt" is required.' }, 400)
  }

  const style = typeof body.style === 'string' ? body.style.trim() : ''
  const prompt = style ? `${basePrompt}. Style: ${style}` : basePrompt
  if (prompt.length > MAX_PROMPT_LENGTH) {
    return json({ error: `Prompt is too long (max ${MAX_PROMPT_LENGTH} characters).` }, 400)
  }

  const input: { prompt: string; steps: number; seed?: number } = {
    prompt,
    steps: DEFAULT_STEPS,
  }
  if (body.steps !== undefined) {
    const steps = Number(body.steps)
    if (!Number.isInteger(steps) || steps < 1 || steps > MAX_STEPS) {
      return json({ error: `"steps" must be an integer between 1 and ${MAX_STEPS}.` }, 400)
    }
    input.steps = steps
  }
  if (body.seed !== undefined) {
    const seed = Number(body.seed)
    if (!Number.isInteger(seed) || seed < 0) {
      return json({ error: '"seed" must be a non-negative integer.' }, 400)
    }
    input.seed = seed
  }

  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${MODEL}`

  let cfResponse: Response
  try {
    cfResponse = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(50_000),
    })
  } catch (error) {
    console.error('Cloudflare Workers AI request failed:', error)
    return json({ error: 'Could not reach the image generation service. Please try again.' }, 502)
  }

  const data = (await cfResponse.json().catch(() => null)) as {
    success?: boolean
    result?: { image?: string }
    errors?: { code?: number; message?: string }[]
  } | null

  if (!cfResponse.ok || !data?.success || !data.result?.image) {
    console.error('Cloudflare Workers AI error:', cfResponse.status, JSON.stringify(data?.errors ?? []))
    const status = cfResponse.status === 429 ? 429 : 502
    const message =
      status === 429
        ? 'Too many requests. Please wait a moment and try again.'
        : 'Image generation failed. Please try a different prompt or try again later.'
    return json({ error: message }, status)
  }

  return json({
    image: `data:image/jpeg;base64,${data.result.image}`,
    model: MODEL,
    steps: input.steps,
  })
}

export const config = {
  path: '/api/generate-image',
}
