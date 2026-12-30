import { z } from 'zod'
import { setTimeout as delay } from 'node:timers/promises'
import { Problem } from './store.ts'

export type Attachment = { mimeType: 'application/pdf' | 'image/jpeg'; bytes: Uint8Array }
export type Generation = {
  instruction: string
  text: string
  files: Attachment[]
  schema: z.ZodType
  maxTokens: number
}
export type Gemini = {
  model: string
  generate: (input: Generation) => Promise<unknown>
}

// Keep credentials and all binary inputs in the server process. Each call
// contains only the documents or conversation selected for this request.
export function configuredGemini(): Gemini | null {
  const key = process.env.GEMINI_API_KEY?.trim() || ''
  if (!key) return null
  const model = process.env.PLANSTEAD_GEMINI_MODEL || 'gemini-3.5-flash-lite'
  if (!/^gemini-[a-z0-9.-]+$/.test(model)) throw new Error('Invalid PLANSTEAD_GEMINI_MODEL.')
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent'

  async function generate({ instruction, text, files, schema, maxTokens }: Generation) {
    // Gemini cannot compile nested arrays with large bounded lengths.
    // Keep the shape in the prompt and enforce all size limits locally.
    const { $schema, ...responseJsonSchema } = z.toJSONSchema(schema, {
      override({ jsonSchema }) {
        delete jsonSchema.maxLength
        delete jsonSchema.minLength
        delete jsonSchema.maxItems
        delete jsonSchema.minItems
      }
    })
    const body = JSON.stringify({
      systemInstruction: { parts: [{ text: instruction }] },
      contents: [{ role: 'user', parts: [
        ...files.map(({ mimeType, bytes }) => ({ inlineData: { mimeType, data: Buffer.from(bytes).toString('base64') } })),
        { text }
      ] }],
      generationConfig: {
        responseMimeType: 'application/json', responseJsonSchema, temperature: 0.1, maxOutputTokens: maxTokens
      }
    })
    const signal = AbortSignal.timeout(maxTokens > 4096 ? 85000 : 26000)
    const request = () => fetch(endpoint, {
      method: 'POST', headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body, signal, redirect: 'error'
    })
    try {
      let response = await request()
      for (let attempt = 0; attempt < 2 && [502, 503, 504].includes(response.status); attempt++) {
        await response.body?.cancel()
        await delay(400 * 2 ** attempt, undefined, { signal })
        response = await request()
      }
      if (!response.ok) await response.body?.cancel()
      if (response.status === 429) throw new Problem(429, 'Gemini is busy. Try again in a minute.')
      if (response.status === 413) throw new Problem(413, 'Submit a smaller PDF with just the floor plan pages.')
      if (!response.ok) throw new Problem(502, 'Gemini could not process this request. Try again later.')
      const candidate = (await response.json()).candidates?.[0]
      const part = candidate?.content?.parts?.find((item: { thought?: boolean; text?: string }) => !item.thought && item.text)
      if (!part || candidate.finishReason !== 'STOP') {
        throw new Problem(422, 'Gemini could not finish reading this input. Try a smaller selection.')
      }
      return JSON.parse(part.text)
    } catch (err) {
      if (err instanceof Problem) throw err
      throw new Problem(502, 'Gemini is temporarily unavailable. Please try again.')
    }
  }
  return { model, generate }
}
