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
export function extractiveSummary(text:string) {
  const normalized=text.replace(/\s+/g,' ').trim()
  if(!normalized)throw new Error('No readable text was found in the uploaded file.')
  const sentences=normalized.split(/(?<=[.!?])\s+(?=[A-Z0-9])/).map(s=>s.trim()).filter(s=>s.length>=24&&!/sample document text|sample demo content/i.test(s))
  const summary=sentences.slice(0,3).join(' ')
  return (summary||normalized).slice(0,1200)
}
export async function analyze(text: string) {
  if (!process.env.GEMINI_API_KEY) throw new Error('AI analysis is not configured. Add GEMINI_API_KEY to enable it.')
  if (!text.trim()) throw new Error('No readable text was found in the latest document version.')
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY)
  const model = genAI.getGenerativeModel({ model: 'gemini-2.5-flash' })
  const result = await model.generateContent(`Analyze this business document. Return only JSON with summary (a clear 2-4 sentence plain-language summary of what the document says), score (integer 0-100), and insights (3-5 short strings covering duration, termination, obligations, and liability where present). Do not invent terms absent from the text. State uncertainty if text is incomplete. Document text:\n${text}`)
  const raw = result.response.text().replace(/^```(?:json)?\s*|\s*```$/g, '')
  const parsed = JSON.parse(raw)
  if (typeof parsed.summary!=='string' || parsed.summary.trim().length<20 || parsed.summary.length>3000 || !Number.isInteger(parsed.score) || parsed.score < 0 || parsed.score > 100 || !Array.isArray(parsed.insights) || parsed.insights.length < 3 || parsed.insights.length > 5) throw new Error('AI returned an invalid analysis')
  return { summary:parsed.summary.trim(), score: parsed.score, insights: parsed.insights.map((s: unknown) => String(s).slice(0, 500)) }
}
