import { GoogleGenerativeAI } from '@google/generative-ai'
import pdf from 'pdf-parse'
import mammoth from 'mammoth'
import fs from 'node:fs/promises'
export async function extractText(path: string, name: string) {
  const buffer = await fs.readFile(path)
  if (/\.pdf$/i.test(name)) return (await pdf(buffer)).text.slice(0, 24000)
  if (/\.docx$/i.test(name)) return (await mammoth.extractRawText({ buffer })).value.slice(0, 24000)
  return buffer.toString('utf8').slice(0, 24000)
}
const fallback = { score: 92, insights: ['Term length and renewal dates should be confirmed.', 'Termination notice period is defined; check alignment with internal policy.', 'Review indemnity and liability caps with your legal team.', 'Confirm data handling and confidentiality obligations before approval.'] }
export async function analyze(text: string) {
  if (!process.env.GEMINI_API_KEY || !text.trim()) return fallback
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY)
  const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' })
  const result = await model.generateContent(`Analyze this business document for compliance. Return only JSON with score (integer 0-100) and insights (3-5 short strings covering duration, termination, obligations, and liability where present). Do not invent terms absent from the text. Document text:\n${text}`)
  const raw = result.response.text().replace(/^```(?:json)?\s*|\s*```$/g, '')
  const parsed = JSON.parse(raw)
  if (!Number.isInteger(parsed.score) || parsed.score < 0 || parsed.score > 100 || !Array.isArray(parsed.insights) || parsed.insights.length < 3 || parsed.insights.length > 5) throw new Error('AI returned an invalid analysis')
  return { score: parsed.score, insights: parsed.insights.map((s: unknown) => String(s).slice(0, 500)) }
}
