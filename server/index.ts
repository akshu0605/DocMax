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
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { db } from './db.js'
import { allow, makeToken, requireAuth } from './auth.js'
import { audit } from './audit.js'
import { analyze, extractText, extractiveSummary } from './ai.js'
import { sendClientInvitation, sendDecisionNotice, sendReviewRequest } from './mail.js'
import { createDemoRouter } from './demo.js'

const app = express()
app.disable('x-powered-by')
const production=process.env.NODE_ENV==='production'
if(production){
  const required=['DATABASE_URL','JWT_SECRET','CLIENT_ORIGIN','APP_URL','UPLOADS_DIR','SMTP_HOST','SMTP_FROM']
  const missing=required.filter(key=>!process.env[key])
  if(missing.length)throw new Error(`Missing required production configuration: ${missing.join(', ')}`)
  if(!process.env.DATABASE_URL!.startsWith('postgresql://')&&!process.env.DATABASE_URL!.startsWith('postgres://'))throw new Error('DATABASE_URL must be a PostgreSQL connection URI.')
  if((process.env.JWT_SECRET||'').length<32)throw new Error('JWT_SECRET must contain at least 32 characters in production.')
  if(!process.env.APP_URL!.startsWith('https://')||!process.env.CLIENT_ORIGIN!.startsWith('https://'))throw new Error('APP_URL and CLIENT_ORIGIN must use HTTPS in production.')
}
if(process.env.TRUST_PROXY==='true')app.set('trust proxy',1)
app.use(helmet({crossOriginOpenerPolicy:{policy:'same-origin-allow-popups'},crossOriginResourcePolicy:{policy:'cross-origin'},contentSecurityPolicy:{directives:{defaultSrc:["'self'"],baseUri:["'self'"],formAction:["'self'"],frameAncestors:["'self'"],objectSrc:["'none'"],scriptSrc:["'self'",'https://apis.google.com','https://accounts.google.com','https://www.gstatic.com'],connectSrc:["'self'",'https://*.googleapis.com','https://accounts.google.com','https://oauth2.googleapis.com','https://*.gstatic.com'],frameSrc:["'self'",'https://docs.google.com','https://drive.google.com','https://accounts.google.com'],imgSrc:["'self'",'data:','blob:','https://*.googleusercontent.com','https://drive.google.com'],styleSrc:["'self'",'https://fonts.googleapis.com'],styleSrcAttr:["'unsafe-inline'"],fontSrc:["'self'",'https://fonts.gstatic.com','data:']}}}))
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }))
app.use(express.json({ limit: '1mb' }))
app.set('json replacer', (_key:string,value:unknown) => typeof value==='bigint'?Number(value):value)
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false }))
app.use('/api/settings/invitations',rateLimit({windowMs:60*60*1000,limit:20,standardHeaders:true,legacyHeaders:false}))
const uploads = path.resolve(process.env.UPLOADS_DIR||'uploads')
fs.mkdirSync(uploads, { recursive: true })
const storage = multer.diskStorage({ destination: uploads, filename: (_req, file, cb) => cb(null, `${randomUUID()}${path.extname(file.originalname).toLowerCase()}`) })
const upload = multer({ storage, limits: { fileSize: 20 * 1024 * 1024, files: 1 }, fileFilter: (_req, file, cb) => /\.(pdf|docx|txt)$/i.test(file.originalname) ? cb(null, true) : cb(new Error('Upload a PDF, DOCX, or TXT file.')) })
const wrap = (fn: (req: express.Request, res: express.Response) => Promise<unknown>) => (req: express.Request, res: express.Response, next: express.NextFunction) => { fn(req,res).catch(next) }
const userSafe = { id: true, fullName: true, email: true, role: true, organizationId: true }
const docInclude = { uploadedBy: { select: { fullName: true } }, assignedManager:{select:{id:true,fullName:true,email:true}}, versions: { orderBy: { versionNumber: 'desc' as const }, include: { uploadedBy: { select: { fullName: true } } } }, auditLogs: { orderBy: { timestamp: 'desc' as const }, include: { user: { select: { fullName: true, role: true } } } } }
const demoMode=process.env.NODE_ENV!=='production'&&!process.env.DATABASE_URL
const publicUrl=(pathname:string)=>`${(process.env.APP_URL||process.env.CLIENT_ORIGIN||'http://localhost:5173').replace(/\/+$/,'')}${pathname}`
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

app.get('/api/health', (_req,res) => res.json({ ok: true, service: 'DocMax API', mode:demoMode?'local-demo':'postgresql',emailConfigured:Boolean(process.env.SMTP_HOST&&process.env.SMTP_FROM),driveConfigured:Boolean(process.env.VITE_GOOGLE_API_KEY&&process.env.VITE_GOOGLE_CLIENT_ID&&process.env.VITE_GOOGLE_APP_ID) }))
if(demoMode)app.use('/api',createDemoRouter(upload))
app.post('/api/auth/register', wrap(async (req,res) => {
  const s = z.object({ fullName:z.string().trim().min(2).max(160), email:z.string().email().max(254), password:z.string().min(10).max(128), organizationName:z.string().trim().min(2).max(160) }).safeParse(req.body)
  if (!s.success) return res.status(400).json({ error: 'Enter a name, a valid email, a 10-character password, and an organization name.' })
  const email = s.data.email.toLowerCase()
  if (await db.user.findUnique({ where:{email} })) return res.status(409).json({ error:'That email is already registered.' })
  const hash = await bcrypt.hash(s.data.password, 12)
  const created = await db.$transaction(async tx => {
    const organization = await tx.organization.create({ data:{name:s.data.organizationName} })
    const user=await tx.user.create({ data:{organizationId:organization.id, fullName:s.data.fullName, email, passwordHash:hash, role:'MANAGER'} })
    await tx.team.create({data:{organizationId:organization.id,managerId:user.id,name:'Client Review Team'}})
    return user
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
  if(expected==='CLIENT'){
    const membership=await db.teamMember.findFirst({where:{userId:user.id,team:{organizationId:user.organizationId}},include:{team:{select:{managerId:true}}}})
    if(!membership)return res.status(403).json({error:'This Client account is not assigned to an active Manager team. Ask your Manager to send you a new invitation.'})
    await db.document.updateMany({where:{organizationId:user.organizationId,uploadedById:user.id,assignedManagerId:null},data:{assignedManagerId:membership.team.managerId}})
  }
  const session = {sub:user.id, organizationId:user.organizationId, role:expected, fullName:user.fullName, email:user.email}
  res.json({token:makeToken(session), user:{...session,id:user.id}})
}))
app.post('/api/auth/accept-invitation',rateLimit({windowMs:15*60*1000,limit:10,standardHeaders:true,legacyHeaders:false}),wrap(async(req,res)=>{
  const s=z.object({token:z.string().min(32).max(128),fullName:z.string().trim().min(2).max(160),password:z.string().min(10).max(128)}).safeParse(req.body)
  if(!s.success)return res.status(400).json({error:'Enter your name and a password of at least 10 characters.'})
  const tokenHash=createHash('sha256').update(s.data.token).digest('hex')
  const invitation=await db.invitation.findUnique({where:{tokenHash},include:{team:{include:{manager:{select:{id:true}}}}}})
  if(!invitation||invitation.acceptedAt||invitation.expiresAt<=new Date())return res.status(410).json({error:'This invitation has expired or was already used. Ask the Manager to send another one.'})
  if(await db.user.findUnique({where:{email:invitation.email}}))return res.status(409).json({error:'This email already has a DocMax account. Sign in or ask the Manager to assign your existing account.'})
  const passwordHash=await bcrypt.hash(s.data.password,12),acceptedAt=new Date()
  const user=await db.$transaction(async tx=>{
    const created=await tx.user.create({data:{organizationId:invitation.organizationId,fullName:s.data.fullName,email:invitation.email,passwordHash,role:'CLIENT'}})
    await tx.teamMember.create({data:{teamId:invitation.teamId,userId:created.id}})
    await tx.invitation.update({where:{id:invitation.id},data:{acceptedAt}})
    return created
  })
  const session={sub:user.id,organizationId:user.organizationId,role:'CLIENT' as const,fullName:user.fullName,email:user.email}
  res.status(201).json({token:makeToken(session),user:{...session,id:user.id}})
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
  const teams=await db.team.findMany({where:{organizationId:req.user!.organizationId,...(req.user!.role==='MANAGER'?{managerId:req.user!.sub}:{members:{some:{userId:req.user!.sub}}})},include:{manager:{select:{id:true,fullName:true,email:true}},members:{include:{user:{select:{id:true,fullName:true,email:true,role:true}}}}},orderBy:{name:'asc'}})
  res.json(teams)
}))
app.post('/api/teams',requireAuth,allow('MANAGER'),wrap(async(req,res)=>{
  const s=z.object({name:z.string().trim().min(2).max(120)}).safeParse(req.body)
  if(!s.success)return res.status(400).json({error:'Enter a team name between 2 and 120 characters.'})
  if(await db.team.findUnique({where:{managerId:req.user!.sub}}) || await db.team.findFirst({where:{organizationId:req.user!.organizationId,name:{equals:s.data.name}}}))return res.status(409).json({error:'This manager already has a team or that team name is taken.'})
  const team=await db.team.create({data:{organizationId:req.user!.organizationId,managerId:req.user!.sub,name:s.data.name},include:{manager:{select:{id:true,fullName:true,email:true}},members:true}})
  res.status(201).json(team)
}))
app.get('/api/settings/invitations',requireAuth,allow('MANAGER'),wrap(async(req,res)=>{
  const team=await db.team.findUnique({where:{managerId:req.user!.sub},select:{id:true}})
  if(!team)return res.json([])
  res.json(await db.invitation.findMany({where:{teamId:team.id,acceptedAt:null,expiresAt:{gt:new Date()}},select:{id:true,email:true,expiresAt:true,createdAt:true},orderBy:{createdAt:'desc'}}))
}))
app.post('/api/settings/invitations',requireAuth,allow('MANAGER'),wrap(async(req,res)=>{
  const s=z.object({email:z.string().email().max(254)}).safeParse(req.body)
  if(!s.success)return res.status(400).json({error:'Enter a valid Client email address.'})
  const email=s.data.email.trim().toLowerCase(),manager=req.user!
  const team=await db.team.findUnique({where:{managerId:manager.sub},include:{manager:{select:{fullName:true}}}})
  if(!team||team.organizationId!==manager.organizationId)return res.status(409).json({error:'Create a Manager team before inviting Clients.'})
  const existing=await db.user.findUnique({where:{email}})
  if(existing){
    if(existing.organizationId!==manager.organizationId||existing.role!=='CLIENT')return res.status(409).json({error:'That email already belongs to another workspace or Manager account.'})
    const membership=await db.teamMember.findFirst({where:{userId:existing.id}})
    if(membership)return res.status(409).json({error:membership.teamId===team.id?'This Client is already on your team.':'This Client is assigned to a different Manager team.'})
    await db.teamMember.create({data:{teamId:team.id,userId:existing.id}})
    return res.status(201).json({email,status:'ASSIGNED'})
  }
  await db.invitation.deleteMany({where:{organizationId:manager.organizationId,email,acceptedAt:null,expiresAt:{lte:new Date()}}})
  const pending=await db.invitation.findFirst({where:{organizationId:manager.organizationId,email,acceptedAt:null,expiresAt:{gt:new Date()}}})
  if(pending)return res.status(409).json({error:'An active invitation has already been sent to this email.'})
  const token=randomBytes(32).toString('hex'),expiresAt=new Date(Date.now()+7*24*60*60*1000)
  const invitation=await db.invitation.create({data:{organizationId:manager.organizationId,teamId:team.id,invitedById:manager.sub,email,tokenHash:createHash('sha256').update(token).digest('hex'),expiresAt}})
  const inviteUrl=publicUrl(`/invite/${token}`)
  try{await sendClientInvitation(email,manager.fullName,team.name,inviteUrl)}catch(error){await db.invitation.delete({where:{id:invitation.id}});console.error('Client invitation email failed:',error);return res.status(503).json({error:'Could not send the invitation email. Check SMTP settings and try again.'})}
  res.status(201).json({email,status:'INVITED',expiresAt})
}))
app.delete('/api/settings/invitations/:id',requireAuth,allow('MANAGER'),wrap(async(req,res)=>{
  const invitation=await db.invitation.findFirst({where:{id:req.params.id,organizationId:req.user!.organizationId,team:{managerId:req.user!.sub},acceptedAt:null}})
  if(!invitation)return res.status(404).json({error:'Pending invitation not found.'})
  await db.invitation.delete({where:{id:invitation.id}})
  res.status(204).end()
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
app.post('/api/documents',requireAuth,allow('CLIENT'),upload.single('file'),wrap(async(req,res)=>{
  if(!req.file)return res.status(400).json({error:'Choose a file to upload.'})
  const s=z.object({title:z.string().trim().min(2).max(240),category:z.enum(['CONTRACTS','POLICIES','INVOICES','NDAS','PROPOSALS']),description:z.string().max(2000).optional()}).safeParse(req.body)
  if(!s.success){fs.unlinkSync(req.file.path);return res.status(400).json({error:'Add a title and choose a document category.'})}
  const u=req.user!, fileUrl=`/uploads/${path.basename(req.file.path)}`,membership=await db.teamMember.findFirst({where:{userId:u.sub,team:{organizationId:u.organizationId}},include:{team:{select:{id:true,managerId:true,name:true}}},orderBy:{joinedAt:'asc'}})
  if(!membership){fs.unlinkSync(req.file.path);return res.status(403).json({error:'Your account is not assigned to a Manager team. Ask a Manager to invite your email first.'})}
  const team=membership.team,manager=await db.user.findFirst({where:{id:team.managerId,organizationId:u.organizationId,role:'MANAGER'},select:{email:true,fullName:true}})
  if(!manager){fs.unlinkSync(req.file.path);return res.status(409).json({error:'The assigned Manager team is no longer active.'})}
  const doc=await db.$transaction(async tx=>{
    const created=await tx.document.create({data:{organizationId:u.organizationId,uploadedById:u.sub,assignedManagerId:team.managerId,title:s.data.title,category:s.data.category,description:s.data.description||'',versions:{create:{versionNumber:1,fileName:req.file!.originalname,fileSize:BigInt(req.file!.size),fileUrl,uploadedById:u.sub}}}})
    await tx.teamMember.upsert({where:{teamId_userId:{teamId:team.id,userId:u.sub}},create:{teamId:team.id,userId:u.sub},update:{}})
    return created
  })
  await audit(u,doc.id,'Uploaded v1')
  try { await analyzeLatest(doc.id,u.organizationId,u) } catch (error) { console.error('Initial document analysis failed:',error) }
  if(process.env.SMTP_HOST&&process.env.SMTP_FROM)try{await sendReviewRequest(manager.email,u.fullName,s.data.title,publicUrl(`/documents/${doc.id}`))}catch(error){console.error('Manager review notification failed:',error)}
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
  const u=req.user!, doc=await db.document.findFirst({where:{id:req.params.id,organizationId:u.organizationId,assignedManagerId:u.sub},include:{uploadedBy:{select:{fullName:true,email:true}}}})
  if(!doc)return res.status(404).json({error:'Document not found.'})
  await db.document.update({where:{id:doc.id},data:{status:s.data.status,managerComment:s.data.comment?.trim()||null}})
  await audit(u,doc.id,s.data.status==='APPROVED'?'Approved':'Rejected')
  if(process.env.SMTP_HOST&&process.env.SMTP_FROM)try{await sendDecisionNotice(doc.uploadedBy.email,u.fullName,doc.title,s.data.status,publicUrl(`/documents/${doc.id}`))}catch(error){console.error('Client review notification failed:',error)}
  res.json(await db.document.findUnique({where:{id:doc.id},include:docInclude}))
}))
app.get('/api/versions/:id/file',requireAuth,wrap(async(req,res)=>{
  const version=await db.documentVersion.findFirst({where:{id:req.params.id,document:{organizationId:req.user!.organizationId,...(req.user!.role==='CLIENT'?{uploadedById:req.user!.sub}:{assignedManagerId:req.user!.sub})}}})
  if(!version)return res.status(404).json({error:'File not found.'})
  res.download(path.join(uploads,path.basename(version.fileUrl)),version.fileName)
}))
app.get('/api/settings/users',requireAuth,allow('MANAGER'),wrap(async(req,res)=>{
  const team=await db.team.findUnique({where:{managerId:req.user!.sub},include:{members:{include:{user:{select:userSafe}},orderBy:{joinedAt:'asc'}}}})
  const manager=await db.user.findFirst({where:{id:req.user!.sub,organizationId:req.user!.organizationId},select:userSafe})
  res.json([...(manager?[manager]:[]),...(team?.members.map(m=>m.user)||[])])
}))
if(production){
  const webRoot=path.resolve('dist')
  app.use(express.static(webRoot,{index:false,maxAge:'1h'}))
  app.get('*',(req,res,next)=>{
    if(req.path==='/api'||req.path.startsWith('/api/')||req.path.startsWith('/uploads/'))return next()
    res.sendFile(path.join(webRoot,'index.html'),error=>{if(error)next(error)})
  })
}
app.use((err: any,_req: express.Request,res: express.Response,_next: express.NextFunction)=>{
  console.error(err)
  const status=err instanceof multer.MulterError||err instanceof Error&&err.message.startsWith('Upload a PDF') ? 400 : 500
  res.status(status).json({error:status===400?err.message:'Something went wrong. Please try again.'})
})
const port=Number(process.env.PORT||4000)
const start=async()=>{
  if(!demoMode)await db.$connect()
  const server=app.listen(port,()=>console.log(`DocMax API listening on port ${port}`))
  const shutdown=(signal:string)=>{console.log(`${signal} received; closing DocMax.`);server.close(()=>{void db.$disconnect().finally(()=>process.exit(0))})}
  process.once('SIGTERM',()=>shutdown('SIGTERM'))
  process.once('SIGINT',()=>shutdown('SIGINT'))
}
start().catch(error=>{console.error('DocMax failed to start:',error);process.exit(1)})
