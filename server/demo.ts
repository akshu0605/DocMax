import express from 'express'
import type multer from 'multer'
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { z } from 'zod'
import bcrypt from 'bcryptjs'
import { allow, makeToken, requireAuth, type Session } from './auth.js'
import { analyze, extractText, extractiveSummary } from './ai.js'

type DemoDoc = {
  id:string; organizationId:string; uploadedById:string; assignedManagerId:string|null; assignedManager:{id:string;fullName:string;email:string}|null; documentSummary:string|null; title:string; category:string; description:string; status:'PENDING'|'APPROVED'|'REJECTED'; complianceScore:number; aiSummary:string; managerComment:string|null; currentVersionNumber:number; createdAt:string; updatedAt:string;
  uploadedBy:{fullName:string}; versions:{id:string;versionNumber:number;fileName:string;fileSize:number;fileUrl:string;uploadedAt:string;uploadedBy:{fullName:string}}[];
  auditLogs:{id:string;action:string;timestamp:string;user:{fullName:string;role:string}}[]
}
const orgId='docmax-local-demo'
const clientUser={id:'demo-client',organizationId:orgId,fullName:'Maya Chen',email:'client@vit.in',role:'CLIENT' as const}
const managerUser={id:'demo-manager',organizationId:orgId,fullName:'Jordan Lee',email:'manager@vit.in',role:'MANAGER' as const}
const demoUsers=[clientUser,managerUser]
const demoPasswords=new Map<string,{password?:string;hash?:string}>([[clientUser.id,{password:'DocMax2026!'}],[managerUser.id,{password:'manager'}]])
type DemoTeam={id:string;organizationId:string;managerId:string;name:string}
const demoTeams:DemoTeam[]=[{id:randomUUID(),organizationId:orgId,managerId:managerUser.id,name:'Operations Review'}]
const demoTeamMembers:{teamId:string;userId:string}[]=[{teamId:demoTeams[0]!.id,userId:clientUser.id}]
const demoInvitations:{id:string;teamId:string;email:string;token:string;expiresAt:string}[]=[]
const now=Date.now()
const iso=(hours:number)=>new Date(now-hours*3600000).toISOString()
const sampleText=(title:string)=>`${title}\n\nSample document text for the DocMax local demo.\n\nTerm: This agreement remains active for 12 months and may renew annually.\nTermination: Either party may terminate with 30 days' written notice.\nObligations: Both parties will protect confidential information.\nLiability: Aggregate liability is capped at fees paid in the prior 12 months.`
const demoDocuments:DemoDoc[]=[
  {id:'demo-vendor-agreement',organizationId:orgId,uploadedById:clientUser.id,assignedManagerId:managerUser.id,assignedManager:{id:managerUser.id,fullName:managerUser.fullName,email:managerUser.email},documentSummary:null,title:'Vendor Agreement',category:'CONTRACTS',description:'A refreshed agreement for our production partner.',status:'APPROVED',complianceScore:0,aiSummary:'[]',managerComment:'Looks good. Please confirm the renewal date.',currentVersionNumber:2,createdAt:iso(38),updatedAt:iso(1),uploadedBy:{fullName:clientUser.fullName},versions:[],auditLogs:[]},
  {id:'demo-data-policy',organizationId:orgId,uploadedById:clientUser.id,assignedManagerId:managerUser.id,assignedManager:{id:managerUser.id,fullName:managerUser.fullName,email:managerUser.email},documentSummary:null,title:'Data Handling Policy',category:'POLICIES',description:'Updated guidelines for customer data.',status:'PENDING',complianceScore:0,aiSummary:'[]',managerComment:null,currentVersionNumber:1,createdAt:iso(20),updatedAt:iso(3),uploadedBy:{fullName:clientUser.fullName},versions:[],auditLogs:[]},
  {id:'demo-q4-invoice',organizationId:orgId,uploadedById:clientUser.id,assignedManagerId:managerUser.id,assignedManager:{id:managerUser.id,fullName:managerUser.fullName,email:managerUser.email},documentSummary:null,title:'Q4 Services Invoice',category:'INVOICES',description:'Quarterly services invoice submitted for review.',status:'PENDING',complianceScore:0,aiSummary:'[]',managerComment:null,currentVersionNumber:1,createdAt:iso(16),updatedAt:iso(5),uploadedBy:{fullName:clientUser.fullName},versions:[],auditLogs:[]},
  {id:'demo-northstar-nda',organizationId:orgId,uploadedById:clientUser.id,assignedManagerId:managerUser.id,assignedManager:{id:managerUser.id,fullName:managerUser.fullName,email:managerUser.email},documentSummary:null,title:'Mutual NDA · Northstar',category:'NDAS',description:'Mutual confidentiality terms for a new partnership.',status:'REJECTED',complianceScore:0,aiSummary:'[]',managerComment:'Please add a clear document destruction timeline.',currentVersionNumber:1,createdAt:iso(32),updatedAt:iso(9),uploadedBy:{fullName:clientUser.fullName},versions:[],auditLogs:[]},
  {id:'demo-launch-proposal',organizationId:orgId,uploadedById:clientUser.id,assignedManagerId:managerUser.id,assignedManager:{id:managerUser.id,fullName:managerUser.fullName,email:managerUser.email},documentSummary:null,title:'Product Launch Proposal',category:'PROPOSALS',description:'Scope and schedule for the spring product launch.',status:'APPROVED',complianceScore:0,aiSummary:'[]',managerComment:null,currentVersionNumber:1,createdAt:iso(55),updatedAt:iso(25),uploadedBy:{fullName:clientUser.fullName},versions:[],auditLogs:[]},
  {id:'demo-studio-maintenance',organizationId:orgId,uploadedById:clientUser.id,assignedManagerId:managerUser.id,assignedManager:{id:managerUser.id,fullName:managerUser.fullName,email:managerUser.email},documentSummary:null,title:'Studio Maintenance Contract',category:'CONTRACTS',description:'Annual maintenance agreement for our studio space.',status:'PENDING',complianceScore:0,aiSummary:'[]',managerComment:null,currentVersionNumber:1,createdAt:iso(62),updatedAt:iso(34),uploadedBy:{fullName:clientUser.fullName},versions:[],auditLogs:[]},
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
  async function summarize(doc:DemoDoc,version:DemoDoc['versions'][number],actor:Session){
    const text=await extractText(path.join(uploads,path.basename(version.fileUrl)),version.fileName)
    if(!process.env.GEMINI_API_KEY){doc.documentSummary=extractiveSummary(text);return}
    let result:Awaited<ReturnType<typeof analyze>>
    try{result=await analyze(text)}catch(error){doc.documentSummary=extractiveSummary(text);throw error}
    doc.documentSummary=result.summary;doc.complianceScore=result.score;doc.aiSummary=JSON.stringify(result.insights)
    doc.auditLogs.unshift({id:randomUUID(),action:'AI Summary Generated',timestamp:new Date().toISOString(),user:{fullName:actor.fullName,role:actor.role}})
  }
  router.post('/auth/login',async(req,res)=>{
    const parsed=z.object({email:z.string().email(),password:z.string().min(1),portal:z.enum(['client','manager'])}).safeParse(req.body)
    if(!parsed.success)return res.status(400).json({error:'Enter your email and password.'})
    const email=parsed.data.email.toLowerCase(),isManager=parsed.data.portal==='manager'
    if(email==='manager@vit.ac')return res.status(400).json({error:'Check the address: the manager demo email ends in vit.in.'})
    const account=demoUsers.find(user=>user.email===email)
    if(!account)return res.status(401).json({error:'Email or password is incorrect.'})
    if(account.role!==(isManager?'MANAGER':'CLIENT'))return res.status(403).json({error:`This is a ${account.role==='MANAGER'?'Manager':'Client'} account. Open /login/${account.role==='MANAGER'?'manager':'client'} to sign in.`})
    if(account.role==='CLIENT'&&!demoTeamMembers.some(m=>m.userId===account.id))return res.status(403).json({error:'This Client account is not assigned to a Manager team. Ask a Manager to invite your email.'})
    const credential=demoPasswords.get(account.id)
    const valid=credential?.hash?await bcrypt.compare(parsed.data.password,credential.hash):credential?.password===parsed.data.password
    if(!valid)return res.status(401).json({error:'Email or password is incorrect.'})
    const session:Session={sub:account.id,organizationId:account.organizationId,fullName:account.fullName,email:account.email,role:account.role}
    res.json({token:makeToken(session),user:{...session,id:account.id}})
  })
  router.post('/auth/accept-invitation',async(req,res)=>{
    const parsed=z.object({token:z.string().min(32).max(128),fullName:z.string().trim().min(2).max(160),password:z.string().min(10).max(128)}).safeParse(req.body)
    if(!parsed.success)return res.status(400).json({error:'Enter your name and a password of at least 10 characters.'})
    const invitation=demoInvitations.find(i=>i.token===parsed.data.token&&new Date(i.expiresAt)>new Date())
    if(!invitation)return res.status(410).json({error:'This invitation has expired or was already used. Ask the Manager to send another one.'})
    if(demoUsers.some(u=>u.email===invitation.email))return res.status(409).json({error:'This email already has a DocMax account. Sign in or ask the Manager for access.'})
    const team=demoTeams.find(t=>t.id===invitation.teamId),manager=team&&demoUsers.find(u=>u.id===team.managerId)
    if(!team||!manager)return res.status(410).json({error:'This Manager team is no longer active.'})
    const user={id:randomUUID(),organizationId:team.organizationId,fullName:parsed.data.fullName,email:invitation.email,role:'CLIENT' as const}
    demoUsers.push(user);demoPasswords.set(user.id,{hash:await bcrypt.hash(parsed.data.password,12)});demoTeamMembers.push({teamId:team.id,userId:user.id});demoInvitations.splice(demoInvitations.indexOf(invitation),1)
    const session:Session={sub:user.id,organizationId:user.organizationId,fullName:user.fullName,email:user.email,role:user.role}
    res.status(201).json({token:makeToken(session),user:{...session,id:user.id}})
  })
  router.post('/auth/register',async(req,res)=>{
    const parsed=z.object({fullName:z.string().trim().min(2).max(160),email:z.string().email().max(254),password:z.string().min(10).max(128),organizationName:z.string().trim().min(2).max(160)}).safeParse(req.body)
    if(!parsed.success)return res.status(400).json({error:'Enter your name, work email, organization, and a password of at least 10 characters.'})
    const email=parsed.data.email.toLowerCase()
    if(demoUsers.some(u=>u.email===email))return res.status(409).json({error:'That email is already registered.'})
    const user={id:randomUUID(),organizationId:randomUUID(),fullName:parsed.data.fullName,email,role:'MANAGER' as const},team={id:randomUUID(),organizationId:user.organizationId,managerId:user.id,name:`${parsed.data.organizationName.slice(0,108)} Review Team`}
    demoUsers.push(user);demoPasswords.set(user.id,{hash:await bcrypt.hash(parsed.data.password,12)});demoTeams.push(team)
    const session:Session={sub:user.id,organizationId:user.organizationId,fullName:user.fullName,email:user.email,role:user.role}
    res.status(201).json({token:makeToken(session),user:{...session,id:user.id}})
  })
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
  router.get('/teams',requireAuth,(req,res)=>res.json(demoTeams.filter(t=>t.organizationId===req.user!.organizationId&&(req.user!.role==='MANAGER'?t.managerId===req.user!.sub:demoTeamMembers.some(m=>m.teamId===t.id&&m.userId===req.user!.sub))).map(team=>({id:team.id,name:team.name,managerId:team.managerId,manager:demoUsers.filter(u=>u.id===team.managerId).map(({id,fullName,email})=>({id,fullName,email}))[0],members:demoTeamMembers.filter(m=>m.teamId===team.id).map(m=>({id:m.userId,user:demoUsers.filter(u=>u.id===m.userId).map(({id,fullName,email,role})=>({id,fullName,email,role}))[0]}))}))))
  router.post('/teams',requireAuth,allow('MANAGER'),(req,res)=>{
    const parsed=z.object({name:z.string().trim().min(2).max(120)}).safeParse(req.body)
    if(!parsed.success)return res.status(400).json({error:'Enter a team name between 2 and 120 characters.'})
    if(demoTeams.some(t=>t.managerId===req.user!.sub)||demoTeams.some(t=>t.organizationId===req.user!.organizationId&&t.name.toLowerCase()===parsed.data.name.toLowerCase()))return res.status(409).json({error:'This manager already has a team or that team name is taken.'})
    const team={id:randomUUID(),organizationId:req.user!.organizationId,managerId:req.user!.sub,name:parsed.data.name};demoTeams.push(team)
    res.status(201).json({id:team.id,name:team.name,manager:{id:req.user!.sub,fullName:req.user!.fullName,email:req.user!.email},members:[]})
  })
  router.get('/settings/invitations',requireAuth,allow('MANAGER'),(req,res)=>{
    const team=demoTeams.find(t=>t.managerId===req.user!.sub&&t.organizationId===req.user!.organizationId)
    res.json(team?demoInvitations.filter(i=>i.teamId===team.id&&new Date(i.expiresAt)>new Date()).map(({id,email,expiresAt,token})=>({id,email,expiresAt,inviteUrl:`http://localhost:5173/invite/${token}`})):[])
  })
  router.post('/settings/invitations',requireAuth,allow('MANAGER'),(req,res)=>{
    const parsed=z.object({email:z.string().email().max(254)}).safeParse(req.body)
    if(!parsed.success)return res.status(400).json({error:'Enter a valid Client email address.'})
    const team=demoTeams.find(t=>t.managerId===req.user!.sub&&t.organizationId===req.user!.organizationId)
    if(!team)return res.status(409).json({error:'Create a Manager team before inviting Clients.'})
    const email=parsed.data.email.trim().toLowerCase(),existing=demoUsers.find(u=>u.email===email)
    if(existing){
      if(existing.organizationId!==req.user!.organizationId||existing.role!=='CLIENT')return res.status(409).json({error:'That email already belongs to another workspace or Manager account.'})
      const membership=demoTeamMembers.find(m=>m.userId===existing.id)
      if(membership)return res.status(409).json({error:membership.teamId===team.id?'This Client is already on your team.':'This Client is assigned to a different Manager team.'})
      demoTeamMembers.push({teamId:team.id,userId:existing.id});return res.status(201).json({email,status:'ASSIGNED'})
    }
    if(demoInvitations.some(i=>i.email===email&&new Date(i.expiresAt)>new Date()))return res.status(409).json({error:'An active invitation has already been sent to this email.'})
    const invite={id:randomUUID(),teamId:team.id,email,token:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+7*24*60*60*1000).toISOString()};demoInvitations.push(invite)
    res.status(201).json({email,status:'INVITED',expiresAt:invite.expiresAt,inviteUrl:`http://localhost:5173/invite/${invite.token}`})
  })
  router.delete('/settings/invitations/:id',requireAuth,allow('MANAGER'),(req,res)=>{
    const index=demoInvitations.findIndex(i=>i.id===req.params.id&&demoTeams.some(t=>t.id===i.teamId&&t.managerId===req.user!.sub))
    if(index<0)return res.status(404).json({error:'Pending invitation not found.'})
    demoInvitations.splice(index,1);res.status(204).end()
  })
  router.get('/documents',requireAuth,(req,res)=>{
    const status=typeof req.query.status==='string'?req.query.status.toUpperCase():''
    const category=typeof req.query.category==='string'?req.query.category.toUpperCase():''
    res.json(demoDocuments.filter(d=>d.organizationId===req.user!.organizationId&&(req.user!.role==='CLIENT'?d.uploadedById===req.user!.sub:d.assignedManagerId===req.user!.sub)&&(!status||d.status===status)&&(!category||d.category===category)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)))
  })
  router.get('/documents/:id',requireAuth,async(req,res)=>{
    const doc=demoDocuments.find(d=>d.id===req.params.id&&d.organizationId===req.user!.organizationId&&(req.user!.role==='CLIENT'?d.uploadedById===req.user!.sub:d.assignedManagerId===req.user!.sub))
    if(!doc)return res.status(404).json({error:'Document not found.'})
    if(!doc.documentSummary&&doc.versions[0])try{doc.documentSummary=extractiveSummary(await extractText(path.join(uploads,path.basename(doc.versions[0].fileUrl)),doc.versions[0].fileName))}catch(error){console.error('Document summary extraction failed:',error)}
    return res.json(doc)
  })
  router.post('/documents',requireAuth,allow('CLIENT'),upload.single('file'),async(req,res)=>{
    if(!req.file)return res.status(400).json({error:'Choose a file to upload.'})
    const parsed=z.object({title:z.string().trim().min(2).max(240),category:z.enum(['CONTRACTS','POLICIES','INVOICES','NDAS','PROPOSALS']),description:z.string().max(2000).optional()}).safeParse(req.body)
    if(!parsed.success){fs.unlinkSync(req.file.path);return res.status(400).json({error:'Add a title and choose a document category.'})}
    const membership=demoTeamMembers.find(m=>m.userId===req.user!.sub),team=membership&&demoTeams.find(t=>t.id===membership.teamId&&t.organizationId===req.user!.organizationId),manager=team&&demoUsers.find(u=>u.id===team.managerId&&u.role==='MANAGER')
    if(!team||!manager){fs.unlinkSync(req.file.path);return res.status(403).json({error:'Your account is not assigned to an active Manager team. Ask a Manager to invite your email first.'})}
    const id=randomUUID(),fileUrl=`/uploads/${path.basename(req.file.path)}`,user={fullName:req.user!.fullName}
    const doc:DemoDoc={id,organizationId:req.user!.organizationId,uploadedById:req.user!.sub,assignedManagerId:manager.id,assignedManager:{id:manager.id,fullName:manager.fullName,email:manager.email},documentSummary:null,title:parsed.data.title,category:parsed.data.category,description:parsed.data.description||'',status:'PENDING',complianceScore:0,aiSummary:'[]',managerComment:null,currentVersionNumber:1,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),uploadedBy:user,versions:[{id:`${id}-version-1`,versionNumber:1,fileName:req.file.originalname,fileSize:req.file.size,fileUrl,uploadedAt:new Date().toISOString(),uploadedBy:user}],auditLogs:[{id:randomUUID(),action:'Approval requested',timestamp:new Date().toISOString(),user:{fullName:req.user!.fullName,role:req.user!.role}}]}
    demoDocuments.unshift(doc)
    try{await summarize(doc,doc.versions[0]!,req.user!)}catch(error){console.error('Automatic summary generation failed:',error)}
    res.status(201).json(doc)
  })
  router.post('/documents/:id/versions',requireAuth,allow('CLIENT'),upload.single('file'),async(req,res)=>{
    if(!req.file)return res.status(400).json({error:'Choose a file to upload.'})
    const doc=demoDocuments.find(d=>d.id===req.params.id&&d.organizationId===req.user!.organizationId&&d.uploadedById===req.user!.sub)
    if(!doc){fs.unlinkSync(req.file.path);return res.status(404).json({error:'Document not found.'})}
    const version=doc.currentVersionNumber+1,uploadedAt=new Date().toISOString(),user={fullName:req.user!.fullName}
    doc.currentVersionNumber=version;doc.status='PENDING';doc.managerComment=null;doc.complianceScore=0;doc.aiSummary='[]';doc.documentSummary=null;doc.updatedAt=uploadedAt
    doc.versions.unshift({id:`${doc.id}-version-${version}`,versionNumber:version,fileName:req.file.originalname,fileSize:req.file.size,fileUrl:`/uploads/${path.basename(req.file.path)}`,uploadedAt,uploadedBy:user})
    doc.auditLogs.unshift({id:randomUUID(),action:`Uploaded v${version}`,timestamp:uploadedAt,user:{fullName:req.user!.fullName,role:req.user!.role}})
    try{await summarize(doc,doc.versions[0]!,req.user!)}catch(error){console.error('Automatic summary generation failed:',error)}
    res.status(201).json(doc)
  })
  router.post('/documents/:id/analyze',requireAuth,allow('MANAGER'),async(req,res)=>{
    if(!process.env.GEMINI_API_KEY)return res.status(503).json({error:'AI analysis is not configured. Add GEMINI_API_KEY to enable it.'})
    const doc=demoDocuments.find(d=>d.id===req.params.id&&d.organizationId===req.user!.organizationId&&d.assignedManagerId===req.user!.sub),version=doc?.versions[0]
    if(!doc||!version)return res.status(404).json({error:'Document not found.'})
    try{
      const result=await analyze(await extractText(path.join(uploads,path.basename(version.fileUrl)),version.fileName))
      doc.documentSummary=result.summary;doc.complianceScore=result.score;doc.aiSummary=JSON.stringify(result.insights);doc.updatedAt=new Date().toISOString()
      doc.auditLogs.unshift({id:randomUUID(),action:'AI Summary Generated',timestamp:doc.updatedAt,user:{fullName:req.user!.fullName,role:req.user!.role}})
      res.json(doc)
    }catch(error){return res.status(422).json({error:error instanceof Error?error.message:'Could not analyze this file. Check the upload and try again.'})}
  })
  router.post('/documents/:id/decision',requireAuth,allow('MANAGER'),(req,res)=>{
    const parsed=z.object({status:z.enum(['APPROVED','REJECTED']),comment:z.string().max(2000).optional()}).safeParse(req.body)
    if(!parsed.success)return res.status(400).json({error:'Choose approve or reject.'})
    if(parsed.data.status==='REJECTED'&&!parsed.data.comment?.trim())return res.status(400).json({error:'Add a review note before sending this document back.'})
    const doc=demoDocuments.find(d=>d.id===req.params.id&&d.organizationId===req.user!.organizationId&&d.assignedManagerId===req.user!.sub)
    if(!doc)return res.status(404).json({error:'Document not found.'})
    doc.status=parsed.data.status;doc.managerComment=parsed.data.comment?.trim()||null;doc.updatedAt=new Date().toISOString()
    doc.auditLogs.unshift({id:randomUUID(),action:parsed.data.status==='APPROVED'?'Approved':'Rejected',timestamp:doc.updatedAt,user:{fullName:req.user!.fullName,role:req.user!.role}})
    res.json(doc)
  })
  router.get('/versions/:id/file',requireAuth,(req,res)=>{
    for(const doc of demoDocuments){
      if(doc.organizationId!==req.user!.organizationId)continue
      if(req.user!.role==='CLIENT'&&doc.uploadedById!==req.user!.sub||req.user!.role==='MANAGER'&&doc.assignedManagerId!==req.user!.sub)continue
      const version=doc.versions.find(v=>v.id===req.params.id)
      if(version)return res.download(path.join(uploads,path.basename(version.fileUrl)),version.fileName)
    }
    return res.status(404).json({error:'File not found.'})
  })
  router.get('/settings/users',requireAuth,allow('MANAGER'),(req,res)=>{
    const team=demoTeams.find(t=>t.managerId===req.user!.sub&&t.organizationId===req.user!.organizationId)
    const memberIds=new Set(team?demoTeamMembers.filter(m=>m.teamId===team.id).map(m=>m.userId):[])
    res.json(demoUsers.filter(u=>u.id===req.user!.sub||memberIds.has(u.id)))
  })
  return router
}
