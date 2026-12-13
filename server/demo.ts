import express from 'express'
import type multer from 'multer'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import bcrypt from 'bcryptjs'
import { allow, makeToken, requireAuth, type Session } from './auth.js'
import { analyze, extractText } from './ai.js'

type DemoDoc = {
  id:string; organizationId:string; title:string; category:string; description:string; status:'PENDING'|'APPROVED'|'REJECTED'; complianceScore:number; aiSummary:string; managerComment:string|null; currentVersionNumber:number; createdAt:string; updatedAt:string;
  uploadedBy:{fullName:string}; versions:{id:string;versionNumber:number;fileName:string;fileSize:number;fileUrl:string;uploadedAt:string;uploadedBy:{fullName:string}}[];
  auditLogs:{id:string;action:string;timestamp:string;user:{fullName:string;role:string}}[]
}
const orgId='docmax-local-demo'
const clientUser={id:'demo-client',organizationId:orgId,fullName:'Maya Chen',email:'client@vit.in',role:'CLIENT' as const}
const managerUser={id:'demo-manager',organizationId:orgId,fullName:'Jordan Lee',email:'manager@vit.in',role:'MANAGER' as const}
const demoUsers=[clientUser,managerUser]
const demoPasswords=new Map<string,{password?:string;hash?:string}>([[clientUser.id,{password:'DocMax2026!'}],[managerUser.id,{password:'manager'}]])
const now=Date.now()
const iso=(hours:number)=>new Date(now-hours*3600000).toISOString()
const sampleText=(title:string)=>`${title}\n\nSample document text for the DocMax local demo.\n\nTerm: This agreement remains active for 12 months and may renew annually.\nTermination: Either party may terminate with 30 days' written notice.\nObligations: Both parties will protect confidential information.\nLiability: Aggregate liability is capped at fees paid in the prior 12 months.`
const demoDocuments:DemoDoc[]=[
  {id:'demo-vendor-agreement',organizationId:orgId,title:'Vendor Agreement',category:'CONTRACTS',description:'A refreshed agreement for our production partner.',status:'APPROVED',complianceScore:0,aiSummary:'[]',managerComment:'Looks good. Please confirm the renewal date.',currentVersionNumber:2,createdAt:iso(38),updatedAt:iso(1),uploadedBy:{fullName:clientUser.fullName},versions:[],auditLogs:[]},
  {id:'demo-data-policy',organizationId:orgId,title:'Data Handling Policy',category:'POLICIES',description:'Updated guidelines for customer data.',status:'PENDING',complianceScore:0,aiSummary:'[]',managerComment:null,currentVersionNumber:1,createdAt:iso(20),updatedAt:iso(3),uploadedBy:{fullName:clientUser.fullName},versions:[],auditLogs:[]},
  {id:'demo-q4-invoice',organizationId:orgId,title:'Q4 Services Invoice',category:'INVOICES',description:'Quarterly services invoice submitted for review.',status:'PENDING',complianceScore:0,aiSummary:'[]',managerComment:null,currentVersionNumber:1,createdAt:iso(16),updatedAt:iso(5),uploadedBy:{fullName:clientUser.fullName},versions:[],auditLogs:[]},
  {id:'demo-northstar-nda',organizationId:orgId,title:'Mutual NDA · Northstar',category:'NDAS',description:'Mutual confidentiality terms for a new partnership.',status:'REJECTED',complianceScore:0,aiSummary:'[]',managerComment:'Please add a clear document destruction timeline.',currentVersionNumber:1,createdAt:iso(32),updatedAt:iso(9),uploadedBy:{fullName:clientUser.fullName},versions:[],auditLogs:[]},
  {id:'demo-launch-proposal',organizationId:orgId,title:'Product Launch Proposal',category:'PROPOSALS',description:'Scope and schedule for the spring product launch.',status:'APPROVED',complianceScore:0,aiSummary:'[]',managerComment:null,currentVersionNumber:1,createdAt:iso(55),updatedAt:iso(25),uploadedBy:{fullName:clientUser.fullName},versions:[],auditLogs:[]},
  {id:'demo-studio-maintenance',organizationId:orgId,title:'Studio Maintenance Contract',category:'CONTRACTS',description:'Annual maintenance agreement for our studio space.',status:'PENDING',complianceScore:0,aiSummary:'[]',managerComment:null,currentVersionNumber:1,createdAt:iso(62),updatedAt:iso(34),uploadedBy:{fullName:clientUser.fullName},versions:[],auditLogs:[]},
]
const uploads=path.resolve('uploads')
fs.mkdirSync(uploads,{recursive:true})
for(const doc of demoDocuments){
  for(let version=1;version<=doc.currentVersionNumber;version++){
    const fileName=`${doc.id}-v${version}.txt`,filePath=path.join(uploads,fileName),body=sampleText(doc.title)
    if(!fs.existsSync(filePath))fs.writeFileSync(filePath,body,'utf8')
    doc.versions.push({id:`${doc.id}-version-${version}`,versionNumber:version,fileName,fileSize:Buffer.byteLength(body),fileUrl:`/uploads/${fileName}`,uploadedAt:iso(version===doc.currentVersionNumber?24:100),uploadedBy:{fullName:clientUser.fullName}})
    doc.auditLogs.push({id:`${doc.id}-audit-upload-${version}`,action:`Uploaded v${version}`,timestamp:iso(version===doc.currentVersionNumber?24:100),user:{fullName:clientUser.fullName,role:'CLIENT'}})
  }
  if(doc.status!=='PENDING')doc.auditLogs.unshift({id:`${doc.id}-audit-review`,action:doc.status==='APPROVED'?'Approved':'Rejected',timestamp:iso(2),user:{fullName:managerUser.fullName,role:'MANAGER'}})
}

export function createDemoRouter(upload:multer.Multer){
  const router=express.Router()
  router.post('/auth/login',async(req,res)=>{
    const parsed=z.object({email:z.string().email(),password:z.string().min(1),portal:z.enum(['client','manager'])}).safeParse(req.body)
    if(!parsed.success)return res.status(400).json({error:'Enter your email and password.'})
    const email=parsed.data.email.toLowerCase(),isManager=parsed.data.portal==='manager'
    if(email==='manager@vit.ac')return res.status(400).json({error:'Check the address: the manager demo email ends in vit.in.'})
    const account=demoUsers.find(user=>user.email===email)
    if(!account)return res.status(401).json({error:'Email or password is incorrect.'})
    if(account.role!==(isManager?'MANAGER':'CLIENT'))return res.status(403).json({error:`This is a ${account.role==='MANAGER'?'Manager':'Client'} account. Open /login/${account.role==='MANAGER'?'manager':'client'} to sign in.`})
    const credential=demoPasswords.get(account.id)
    const valid=credential?.hash?await bcrypt.compare(parsed.data.password,credential.hash):credential?.password===parsed.data.password
    if(!valid)return res.status(401).json({error:'Email or password is incorrect.'})
    const session:Session={sub:account.id,organizationId:account.organizationId,fullName:account.fullName,email:account.email,role:account.role}
    res.json({token:makeToken(session),user:{...session,id:account.id}})
  })
  router.post('/auth/register',(_req,res)=>res.status(503).json({error:'Registration needs a configured SQL Server. Local demo accounts are ready on the sign-in page.'}))
  router.post('/auth/password',requireAuth,async(req,res)=>{
    const parsed=z.object({currentPassword:z.string().min(1).max(128),newPassword:z.string().min(10).max(128)}).safeParse(req.body)
    if(!parsed.success)return res.status(400).json({error:'Enter your current password and a new password of at least 10 characters.'})
    const account=demoUsers.find(u=>u.id===req.user!.sub&&u.organizationId===req.user!.organizationId),credential=account&&demoPasswords.get(account.id)
    if(!account||!credential)return res.status(404).json({error:'Account not found.'})
    const valid=credential.hash?await bcrypt.compare(parsed.data.currentPassword,credential.hash):credential.password===parsed.data.currentPassword
    if(!valid)return res.status(401).json({error:'Current password is incorrect.'})
    demoPasswords.set(account.id,{hash:await bcrypt.hash(parsed.data.newPassword,12)})
    res.json({message:'Password updated.'})
  })
  router.get('/auth/me',requireAuth,(req,res)=>res.json({user:req.user}))
  router.get('/documents',requireAuth,(req,res)=>{
    const status=typeof req.query.status==='string'?req.query.status.toUpperCase():''
    const category=typeof req.query.category==='string'?req.query.category.toUpperCase():''
    res.json(demoDocuments.filter(d=>d.organizationId===req.user!.organizationId&&(!status||d.status===status)&&(!category||d.category===category)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)))
  })
  router.get('/documents/:id',requireAuth,(req,res)=>{
    const doc=demoDocuments.find(d=>d.id===req.params.id&&d.organizationId===req.user!.organizationId)
    return doc?res.json(doc):res.status(404).json({error:'Document not found.'})
  })
  router.post('/documents',requireAuth,allow('CLIENT'),upload.single('file'),async(req,res)=>{
    if(!req.file)return res.status(400).json({error:'Choose a file to upload.'})
    const parsed=z.object({title:z.string().trim().min(2).max(240),category:z.enum(['CONTRACTS','POLICIES','INVOICES','NDAS','PROPOSALS']),description:z.string().max(2000).optional()}).safeParse(req.body)
    if(!parsed.success){fs.unlinkSync(req.file.path);return res.status(400).json({error:'Add a title and choose a document category.'})}
    const id=randomUUID(),fileUrl=`/uploads/${path.basename(req.file.path)}`,user={fullName:req.user!.fullName}
    const doc:DemoDoc={id,organizationId:req.user!.organizationId,title:parsed.data.title,category:parsed.data.category,description:parsed.data.description||'',status:'PENDING',complianceScore:0,aiSummary:'[]',managerComment:null,currentVersionNumber:1,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),uploadedBy:user,versions:[{id:`${id}-version-1`,versionNumber:1,fileName:req.file.originalname,fileSize:req.file.size,fileUrl,uploadedAt:new Date().toISOString(),uploadedBy:user}],auditLogs:[{id:randomUUID(),action:'Uploaded v1',timestamp:new Date().toISOString(),user:{fullName:req.user!.fullName,role:req.user!.role}}]}
    demoDocuments.unshift(doc)
    res.status(201).json(doc)
  })
  router.post('/documents/:id/versions',requireAuth,allow('CLIENT'),upload.single('file'),(req,res)=>{
    if(!req.file)return res.status(400).json({error:'Choose a file to upload.'})
    const doc=demoDocuments.find(d=>d.id===req.params.id&&d.organizationId===req.user!.organizationId)
    if(!doc){fs.unlinkSync(req.file.path);return res.status(404).json({error:'Document not found.'})}
    const version=doc.currentVersionNumber+1,uploadedAt=new Date().toISOString(),user={fullName:req.user!.fullName}
    doc.currentVersionNumber=version;doc.status='PENDING';doc.managerComment=null;doc.complianceScore=0;doc.aiSummary='[]';doc.updatedAt=uploadedAt
    doc.versions.unshift({id:`${doc.id}-version-${version}`,versionNumber:version,fileName:req.file.originalname,fileSize:req.file.size,fileUrl:`/uploads/${path.basename(req.file.path)}`,uploadedAt,uploadedBy:user})
    doc.auditLogs.unshift({id:randomUUID(),action:`Uploaded v${version}`,timestamp:uploadedAt,user:{fullName:req.user!.fullName,role:req.user!.role}})
    res.status(201).json(doc)
  })
  router.post('/documents/:id/analyze',requireAuth,allow('MANAGER'),async(req,res)=>{
    if(!process.env.GEMINI_API_KEY)return res.status(503).json({error:'AI analysis is not configured. Add GEMINI_API_KEY to enable it.'})
    const doc=demoDocuments.find(d=>d.id===req.params.id&&d.organizationId===req.user!.organizationId),version=doc?.versions[0]
    if(!doc||!version)return res.status(404).json({error:'Document not found.'})
    try{
      const result=await analyze(await extractText(path.join(uploads,path.basename(version.fileUrl)),version.fileName))
      doc.complianceScore=result.score;doc.aiSummary=JSON.stringify(result.insights);doc.updatedAt=new Date().toISOString()
      doc.auditLogs.unshift({id:randomUUID(),action:'AI Analysis Completed',timestamp:doc.updatedAt,user:{fullName:req.user!.fullName,role:req.user!.role}})
      res.json(doc)
    }catch(error){return res.status(422).json({error:error instanceof Error?error.message:'Could not analyze this file. Check the upload and try again.'})}
  })
  router.post('/documents/:id/decision',requireAuth,allow('MANAGER'),(req,res)=>{
    const parsed=z.object({status:z.enum(['APPROVED','REJECTED']),comment:z.string().max(2000).optional()}).safeParse(req.body)
    if(!parsed.success)return res.status(400).json({error:'Choose approve or reject.'})
    if(parsed.data.status==='REJECTED'&&!parsed.data.comment?.trim())return res.status(400).json({error:'Add a review note before sending this document back.'})
    const doc=demoDocuments.find(d=>d.id===req.params.id&&d.organizationId===req.user!.organizationId)
    if(!doc)return res.status(404).json({error:'Document not found.'})
    doc.status=parsed.data.status;doc.managerComment=parsed.data.comment?.trim()||null;doc.updatedAt=new Date().toISOString()
    doc.auditLogs.unshift({id:randomUUID(),action:parsed.data.status==='APPROVED'?'Approved':'Rejected',timestamp:doc.updatedAt,user:{fullName:req.user!.fullName,role:req.user!.role}})
    res.json(doc)
  })
  router.get('/versions/:id/file',requireAuth,(req,res)=>{
    for(const doc of demoDocuments){
      if(doc.organizationId!==req.user!.organizationId)continue
      const version=doc.versions.find(v=>v.id===req.params.id)
      if(version)return res.download(path.join(uploads,path.basename(version.fileUrl)),version.fileName)
    }
    return res.status(404).json({error:'File not found.'})
  })
  router.get('/settings/users',requireAuth,allow('MANAGER'),(req,res)=>res.json(demoUsers.filter(u=>u.organizationId===req.user!.organizationId)))
  router.post('/settings/users',requireAuth,allow('MANAGER'),async(req,res)=>{
    const parsed=z.object({fullName:z.string().trim().min(2).max(160),email:z.string().email().max(254),role:z.enum(['CLIENT','MANAGER']),password:z.string().min(10).max(128)}).safeParse(req.body)
    if(!parsed.success)return res.status(400).json({error:'Check the name, email, role, and password (at least 10 characters).'})
    const email=parsed.data.email.toLowerCase()
    if(demoUsers.some(u=>u.email===email))return res.status(409).json({error:'That email is already registered.'})
    const user={id:randomUUID(),organizationId:req.user!.organizationId,fullName:parsed.data.fullName,email,role:parsed.data.role}
    const passwordHash=await bcrypt.hash(parsed.data.password,12)
    demoPasswords.set(user.id,{hash:passwordHash})
    demoUsers.push(user)
    res.status(201).json(user)
  })
  return router
}
