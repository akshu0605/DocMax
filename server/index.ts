import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import rateLimit from 'express-rate-limit'
import multer from 'multer'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { db } from './db.js'
import { allow, makeToken, requireAuth } from './auth.js'
import { audit } from './audit.js'
import { analyze, extractText, extractiveSummary } from './ai.js'
import { createDemoRouter } from './demo.js'

const app = express()
app.disable('x-powered-by')
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }))
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }))
app.use(express.json({ limit: '1mb' }))
app.set('json replacer', (_key:string,value:unknown) => typeof value==='bigint'?Number(value):value)
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false }))
const uploads = path.resolve('uploads')
fs.mkdirSync(uploads, { recursive: true })
const storage = multer.diskStorage({ destination: uploads, filename: (_req, file, cb) => cb(null, `${randomUUID()}${path.extname(file.originalname).toLowerCase()}`) })
const upload = multer({ storage, limits: { fileSize: 20 * 1024 * 1024, files: 1 }, fileFilter: (_req, file, cb) => /\.(pdf|docx|txt)$/i.test(file.originalname) ? cb(null, true) : cb(new Error('Upload a PDF, DOCX, or TXT file.')) })
const wrap = (fn: (req: express.Request, res: express.Response) => Promise<unknown>) => (req: express.Request, res: express.Response, next: express.NextFunction) => { fn(req,res).catch(next) }
const userSafe = { id: true, fullName: true, email: true, role: true, organizationId: true }
const docInclude = { uploadedBy: { select: { fullName: true } }, assignedManager:{select:{id:true,fullName:true,email:true}}, versions: { orderBy: { versionNumber: 'desc' as const }, include: { uploadedBy: { select: { fullName: true } } } }, auditLogs: { orderBy: { timestamp: 'desc' as const }, include: { user: { select: { fullName: true, role: true } } } } }
const demoMode=process.env.NODE_ENV!=='production'&&!process.env.DATABASE_URL
async function analyzeLatest(documentId:string, organizationId:string, user:Express.Request['user']) {
  const latest=await db.document.findFirst({where:{id:documentId,organizationId},include:{versions:{orderBy:{versionNumber:'desc'},take:1}}})
  const version=latest?.versions[0]
  if(!latest||!version)return
  const text=await extractText(path.join(uploads,path.basename(version.fileUrl)),version.fileName)
  if(!process.env.GEMINI_API_KEY){await db.document.update({where:{id:documentId},data:{documentSummary:extractiveSummary(text)}});return}
  let result:Awaited<ReturnType<typeof analyze>>
  try{result=await analyze(text)}catch(error){await db.document.update({where:{id:documentId},data:{documentSummary:extractiveSummary(text)}});throw error}
  await db.document.update({where:{id:documentId},data:{documentSummary:result.summary,complianceScore:result.score,aiSummary:JSON.stringify(result.insights)}})
  if(user)await audit(user,documentId,'AI Analysis Completed')
}

app.get('/api/health', (_req,res) => res.json({ ok: true, service: 'DocMax API', mode:demoMode?'local-demo':'sqlserver' }))
if(demoMode)app.use('/api',createDemoRouter(upload))
app.post('/api/auth/register', wrap(async (req,res) => {
  const s = z.object({ fullName:z.string().trim().min(2).max(160), email:z.string().email().max(254), password:z.string().min(10).max(128), organizationName:z.string().trim().min(2).max(160) }).safeParse(req.body)
  if (!s.success) return res.status(400).json({ error: 'Enter a name, a valid email, a 10-character password, and an organization name.' })
  const email = s.data.email.toLowerCase()
  if (await db.user.findUnique({ where:{email} })) return res.status(409).json({ error:'That email is already registered.' })
  const hash = await bcrypt.hash(s.data.password, 12)
  const created = await db.$transaction(async tx => {
    const organization = await tx.organization.create({ data:{name:s.data.organizationName} })
    return tx.user.create({ data:{organizationId:organization.id, fullName:s.data.fullName, email, passwordHash:hash, role:'MANAGER'} })
  })
  const session = { sub:created.id, organizationId:created.organizationId, role:'MANAGER' as const, fullName:created.fullName, email:created.email }
  res.status(201).json({ token:makeToken(session), user:{...session, id:created.id} })
}))
app.post('/api/auth/login', wrap(async (req,res) => {
  const s = z.object({email:z.string().email(),password:z.string().min(1),portal:z.enum(['client','manager'])}).safeParse(req.body)
  if (!s.success) return res.status(400).json({error:'Enter your email and password.'})
  const user = await db.user.findUnique({where:{email:s.data.email.toLowerCase()}})
  const valid = user ? await bcrypt.compare(s.data.password,user.passwordHash) : false
  if (!user || !valid) return res.status(401).json({error:'Email or password is incorrect.'})
  const expected: 'CLIENT'|'MANAGER' = s.data.portal === 'client' ? 'CLIENT' : 'MANAGER'
  if (user.role !== expected) return res.status(403).json({error:`This account belongs to the ${user.role === 'CLIENT' ? 'Client' : 'Manager'} portal. Please use that sign-in page.`})
  const session = {sub:user.id, organizationId:user.organizationId, role:expected, fullName:user.fullName, email:user.email}
  res.json({token:makeToken(session), user:{...session,id:user.id}})
}))
app.post('/api/auth/password',requireAuth,wrap(async(req,res)=>{
  const s=z.object({currentPassword:z.string().min(1).max(128),newPassword:z.string().min(10).max(128)}).safeParse(req.body)
  if(!s.success)return res.status(400).json({error:'Enter your current password and a new password of at least 10 characters.'})
  const user=await db.user.findFirst({where:{id:req.user!.sub,organizationId:req.user!.organizationId}})
  if(!user)return res.status(404).json({error:'Account not found.'})
  if(!await bcrypt.compare(s.data.currentPassword,user.passwordHash))return res.status(401).json({error:'Current password is incorrect.'})
  await db.user.update({where:{id:user.id},data:{passwordHash:await bcrypt.hash(s.data.newPassword,12)}})
  res.json({message:'Password updated.'})
}))
app.get('/api/auth/me',requireAuth,(req,res)=>res.json({user:req.user}))
app.get('/api/teams',requireAuth,wrap(async(req,res)=>{
  const teams=await db.team.findMany({where:{organizationId:req.user!.organizationId},include:{manager:{select:{id:true,fullName:true,email:true}},members:{include:{user:{select:{id:true,fullName:true,email:true,role:true}}}}},orderBy:{name:'asc'}})
  res.json(teams.map(team=>req.user!.role==='MANAGER'?team:{...team,members:[]}))
}))
app.post('/api/teams',requireAuth,allow('MANAGER'),wrap(async(req,res)=>{
  const s=z.object({name:z.string().trim().min(2).max(120)}).safeParse(req.body)
  if(!s.success)return res.status(400).json({error:'Enter a team name between 2 and 120 characters.'})
  if(await db.team.findUnique({where:{managerId:req.user!.sub}}) || await db.team.findFirst({where:{organizationId:req.user!.organizationId,name:{equals:s.data.name}}}))return res.status(409).json({error:'This manager already has a team or that team name is taken.'})
  const team=await db.team.create({data:{organizationId:req.user!.organizationId,managerId:req.user!.sub,name:s.data.name},include:{manager:{select:{id:true,fullName:true,email:true}},members:true}})
  res.status(201).json(team)
}))
app.get('/api/documents',requireAuth,wrap(async(req,res)=>{
  const status = typeof req.query.status==='string' ? req.query.status.toUpperCase() : undefined
  const category = typeof req.query.category==='string' ? req.query.category.toUpperCase() : undefined
  const where: Record<string,unknown> = {organizationId:req.user!.organizationId,...(req.user!.role==='CLIENT'?{uploadedById:req.user!.sub}:{assignedManagerId:req.user!.sub})}
  if (status && ['PENDING','APPROVED','REJECTED'].includes(status)) where.status=status
  if (category && ['CONTRACTS','POLICIES','INVOICES','NDAS','PROPOSALS'].includes(category)) where.category=category
  res.json(await db.document.findMany({where,include:docInclude,orderBy:{updatedAt:'desc'}}))
}))
app.get('/api/documents/:id',requireAuth,wrap(async(req,res)=>{
  const doc=await db.document.findFirst({where:{id:req.params.id,organizationId:req.user!.organizationId,...(req.user!.role==='CLIENT'?{uploadedById:req.user!.sub}:{assignedManagerId:req.user!.sub})},include:{...docInclude,versions:{orderBy:{versionNumber:'desc'},include:{uploadedBy:{select:{fullName:true}}}}}})
  if(!doc)return res.status(404).json({error:'Document not found.'})
  if(!doc.documentSummary&&doc.versions[0]){
    try{const summary=extractiveSummary(await extractText(path.join(uploads,path.basename(doc.versions[0].fileUrl)),doc.versions[0].fileName));await db.document.update({where:{id:doc.id},data:{documentSummary:summary}});doc.documentSummary=summary}catch(error){console.error('Document summary extraction failed:',error)}
  }
  res.json(doc)
}))
app.post('/api/documents/:id/assign',requireAuth,allow('CLIENT'),wrap(async(req,res)=>{
  const s=z.object({teamId:z.string().uuid()}).safeParse(req.body)
  if(!s.success)return res.status(400).json({error:'Choose a manager team.'})
  const u=req.user!,doc=await db.document.findFirst({where:{id:req.params.id,organizationId:u.organizationId,uploadedById:u.sub}})
  if(!doc)return res.status(404).json({error:'Document not found.'})
  const team=await db.team.findFirst({where:{id:s.data.teamId,organizationId:u.organizationId},select:{id:true,managerId:true}})
  if(!team)return res.status(400).json({error:'Choose an active manager team for this approval request.'})
  await db.$transaction([db.document.update({where:{id:doc.id},data:{assignedManagerId:team.managerId,status:'PENDING',managerComment:null}}),db.teamMember.upsert({where:{teamId_userId:{teamId:team.id,userId:u.sub}},create:{teamId:team.id,userId:u.sub},update:{}})])
  await audit(u,doc.id,'Approval requested')
  res.json(await db.document.findUnique({where:{id:doc.id},include:docInclude}))
}))
app.post('/api/documents',requireAuth,allow('CLIENT'),upload.single('file'),wrap(async(req,res)=>{
  if(!req.file)return res.status(400).json({error:'Choose a file to upload.'})
  const s=z.object({title:z.string().trim().min(2).max(240),category:z.enum(['CONTRACTS','POLICIES','INVOICES','NDAS','PROPOSALS']),teamId:z.string().uuid(),description:z.string().max(2000).optional()}).safeParse(req.body)
  if(!s.success){fs.unlinkSync(req.file.path);return res.status(400).json({error:'Add a title and choose a document category.'})}
  const u=req.user!, fileUrl=`/uploads/${path.basename(req.file.path)}`,team=await db.team.findFirst({where:{id:s.data.teamId,organizationId:u.organizationId},select:{id:true,managerId:true}})
  if(!team){fs.unlinkSync(req.file.path);return res.status(400).json({error:'Choose an active manager team for this approval request.'})}
  const doc=await db.$transaction(async tx=>{
    const created=await tx.document.create({data:{organizationId:u.organizationId,uploadedById:u.sub,assignedManagerId:team.managerId,title:s.data.title,category:s.data.category,description:s.data.description||'',versions:{create:{versionNumber:1,fileName:req.file!.originalname,fileSize:BigInt(req.file!.size),fileUrl,uploadedById:u.sub}}}})
    await tx.teamMember.upsert({where:{teamId_userId:{teamId:team.id,userId:u.sub}},create:{teamId:team.id,userId:u.sub},update:{}})
    return created
  })
  await audit(u,doc.id,'Uploaded v1')
  try { await analyzeLatest(doc.id,u.organizationId,u) } catch (error) { console.error('Initial document analysis failed:',error) }
  res.status(201).json(await db.document.findUnique({where:{id:doc.id},include:docInclude}))
}))
app.post('/api/documents/:id/versions',requireAuth,allow('CLIENT'),upload.single('file'),wrap(async(req,res)=>{
  if(!req.file)return res.status(400).json({error:'Choose a file to upload.'})
  const u=req.user!, doc=await db.document.findFirst({where:{id:req.params.id,organizationId:u.organizationId,uploadedById:u.sub}})
  if(!doc){fs.unlinkSync(req.file.path);return res.status(404).json({error:'Document not found.'})}
  const version=doc.currentVersionNumber+1
  await db.$transaction([db.documentVersion.create({data:{documentId:doc.id,versionNumber:version,fileName:req.file.originalname,fileSize:BigInt(req.file.size),fileUrl:`/uploads/${path.basename(req.file.path)}`,uploadedById:u.sub}}),db.document.update({where:{id:doc.id},data:{currentVersionNumber:version,status:'PENDING',managerComment:null,complianceScore:0,aiSummary:null,documentSummary:null}})])
  await audit(u,doc.id,`Uploaded v${version}`)
  try { await analyzeLatest(doc.id,u.organizationId,u) } catch (error) { console.error('New version analysis failed:',error) }
  res.status(201).json(await db.document.findUnique({where:{id:doc.id},include:docInclude}))
}))
app.post('/api/documents/:id/analyze',requireAuth,allow('MANAGER'),wrap(async(req,res)=>{
  if(!process.env.GEMINI_API_KEY)return res.status(503).json({error:'AI analysis is not configured. Add GEMINI_API_KEY to enable it.'})
  const u=req.user!, doc=await db.document.findFirst({where:{id:req.params.id,organizationId:u.organizationId,assignedManagerId:u.sub},include:{versions:{orderBy:{versionNumber:'desc'},take:1}}})
  const version=doc?.versions[0]
  if(!doc||!version)return res.status(404).json({error:'Document not found.'})
  const result=await analyze(await extractText(path.join(uploads,path.basename(version.fileUrl)),version.fileName))
  await db.document.update({where:{id:doc.id},data:{documentSummary:result.summary,complianceScore:result.score,aiSummary:JSON.stringify(result.insights)}})
  await audit(u,doc.id,'AI Analysis Completed')
  res.json(await db.document.findUnique({where:{id:doc.id},include:docInclude}))
}))
app.post('/api/documents/:id/decision',requireAuth,allow('MANAGER'),wrap(async(req,res)=>{
  const s=z.object({status:z.enum(['APPROVED','REJECTED']),comment:z.string().max(2000).optional()}).safeParse(req.body)
  if(!s.success)return res.status(400).json({error:'Choose approve or reject.'})
  if(s.data.status==='REJECTED'&&!s.data.comment?.trim())return res.status(400).json({error:'Add a review note before sending this document back.'})
  const u=req.user!, doc=await db.document.findFirst({where:{id:req.params.id,organizationId:u.organizationId,assignedManagerId:u.sub}})
  if(!doc)return res.status(404).json({error:'Document not found.'})
  await db.document.update({where:{id:doc.id},data:{status:s.data.status,managerComment:s.data.comment?.trim()||null}})
  await audit(u,doc.id,s.data.status==='APPROVED'?'Approved':'Rejected')
  res.json(await db.document.findUnique({where:{id:doc.id},include:docInclude}))
}))
app.get('/api/versions/:id/file',requireAuth,wrap(async(req,res)=>{
  const version=await db.documentVersion.findFirst({where:{id:req.params.id,document:{organizationId:req.user!.organizationId,...(req.user!.role==='CLIENT'?{uploadedById:req.user!.sub}:{assignedManagerId:req.user!.sub})}}})
  if(!version)return res.status(404).json({error:'File not found.'})
  res.download(path.join(uploads,path.basename(version.fileUrl)),version.fileName)
}))
app.get('/api/settings/users',requireAuth,allow('MANAGER'),wrap(async(req,res)=>res.json(await db.user.findMany({where:{organizationId:req.user!.organizationId},select:userSafe,orderBy:{createdAt:'asc'}}))))
app.post('/api/settings/users',requireAuth,allow('MANAGER'),wrap(async(req,res)=>{
  const s=z.object({fullName:z.string().trim().min(2).max(160),email:z.string().email().max(254),role:z.enum(['CLIENT','MANAGER']),password:z.string().min(10).max(128)}).safeParse(req.body)
  if(!s.success)return res.status(400).json({error:'Check the name, email, role, and password (at least 10 characters).'})
  const email=s.data.email.toLowerCase()
  if(await db.user.findUnique({where:{email}}))return res.status(409).json({error:'That email is already registered.'})
  res.status(201).json(await db.user.create({data:{organizationId:req.user!.organizationId,fullName:s.data.fullName,email,role:s.data.role,passwordHash:await bcrypt.hash(s.data.password,12)},select:userSafe}))
}))
app.use((err: any,_req: express.Request,res: express.Response,_next: express.NextFunction)=>{
  console.error(err)
  const status=err instanceof multer.MulterError ? 400 : 500
  res.status(status).json({error:status===400?err.message:'Something went wrong. Please try again.'})
})
const port=Number(process.env.PORT||4000)
app.listen(port,()=>console.log(`DocMax API listening on http://localhost:${port}`))
