import 'dotenv/config'
import { PrismaClient } from '../generated/prisma/client.js'
import { PrismaMssql } from '@prisma/adapter-mssql'
import bcrypt from 'bcryptjs'
import fs from 'node:fs/promises'
import path from 'node:path'
const db=new PrismaClient({adapter:new PrismaMssql({server:process.env.DB_SERVER||'localhost',port:Number(process.env.DB_PORT||1433),database:process.env.DB_NAME||'DocMax',user:process.env.DB_USER||'sa',password:process.env.DB_PASSWORD||'',options:{encrypt:true,trustServerCertificate:process.env.DB_TRUST_SERVER_CERTIFICATE==='true'}})})
const uploads=path.resolve('uploads')
await fs.mkdir(uploads,{recursive:true})
const clientHash=await bcrypt.hash('DocMax2026!',12),managerHash=await bcrypt.hash('manager',12)
const org=await db.organization.upsert({where:{id:'d0c00000-0000-4000-8000-000000000001'},update:{name:'Acme Studio'},create:{id:'d0c00000-0000-4000-8000-000000000001',name:'Acme Studio'}})
await db.auditLog.deleteMany({where:{organizationId:org.id}})
await db.document.deleteMany({where:{organizationId:org.id}})
await db.user.deleteMany({where:{organizationId:org.id,email:{in:['maya@docmax.demo','manager@docmax.demo']}}})
const client=await db.user.upsert({where:{email:'client@vit.in'},update:{fullName:'Maya Chen',organizationId:org.id,passwordHash:clientHash,role:'CLIENT'},create:{organizationId:org.id,fullName:'Maya Chen',email:'client@vit.in',passwordHash:clientHash,role:'CLIENT'}})
const manager=await db.user.upsert({where:{email:'manager@vit.in'},update:{fullName:'Jordan Lee',organizationId:org.id,passwordHash:managerHash,role:'MANAGER'},create:{organizationId:org.id,fullName:'Jordan Lee',email:'manager@vit.in',passwordHash:managerHash,role:'MANAGER'}})
const sample=[
 {title:'Vendor Agreement',category:'CONTRACTS' as const,status:'APPROVED' as const,score:92,description:'A refreshed agreement for our studio’s new production partner.',insights:['Initial term is 24 months, with an annual renewal option.','Either party may terminate with 30 days’ written notice.','Confidentiality obligations continue for 3 years after termination.','Liability is capped at fees paid in the prior 12 months; confirm carve-outs.'],versions:2},
 {title:'Data Handling Policy',category:'POLICIES' as const,status:'PENDING' as const,score:86,description:'Updated guidelines for handling and sharing customer data.',insights:['Personal data access is limited to authorized team members.','The incident notification window is 72 hours.','Confirm the retention schedule covers archived backups.'],versions:1},
 {title:'Q4 Services Invoice',category:'INVOICES' as const,status:'PENDING' as const,score:78,description:'Quarterly services invoice submitted for review.',insights:['Invoice total matches the listed line items.','Payment is due within 30 days of receipt.','Verify the purchase order reference before payment.'],versions:1},
 {title:'Mutual NDA · Northstar',category:'NDAS' as const,status:'REJECTED' as const,score:64,description:'Mutual confidentiality terms for an upcoming partnership.',insights:['Confidentiality term is 2 years from disclosure.','The permitted-use clause could be more specific.','No clear return or destruction timeline is specified.'],versions:1},
 {title:'Product Launch Proposal',category:'PROPOSALS' as const,status:'APPROVED' as const,score:95,description:'Scope and schedule for the spring product launch.',insights:['Delivery schedule runs for 10 weeks.','Milestone acceptance is tied to written sign-off.','Out-of-scope work requires a separate change request.'],versions:1},
 {title:'Studio Maintenance Contract',category:'CONTRACTS' as const,status:'PENDING' as const,score:81,description:'Annual maintenance agreement for our studio space.',insights:['Agreement term is 12 months.','Cancellation requires 60 days’ notice.','After-hours response fees are listed separately.'],versions:1}
]
for(let i=0;i<sample.length;i++){
 const s=sample[i]!,id=`d0c00000-0000-4000-8000-${String(i+10).padStart(12,'0')}`
 const versions=[] as {versionNumber:number;fileName:string;fileSize:bigint;fileUrl:string;uploadedById:string;uploadedAt:Date}[]
 for(let v=1;v<=s.versions;v++){
  const fileName=`${s.title.toLowerCase().replace(/[^a-z0-9]+/g,'-')}-v${v}.txt`,fileUrl=`/uploads/${id}-v${v}.txt`
  const body=`${s.title}\n\n${s.description}\n\nTerm: The agreement is effective for 24 months from the date of signature. It may renew annually.\nTermination: Either party may terminate with 30 days’ written notice.\nObligations: The parties will protect confidential information and use it only for the agreed purposes.\nLiability: Aggregate liability is capped at fees paid in the prior 12 months, subject to applicable exceptions.\n\nThis text file is sample demo content for the DocMax review workspace.`
  await fs.writeFile(path.join(uploads,`${id}-v${v}.txt`),body,'utf8')
  versions.push({versionNumber:v,fileName,fileSize:BigInt(Buffer.byteLength(body)),fileUrl,uploadedById:client.id,uploadedAt:new Date(Date.now()-(s.versions-v)*86400000)})
 }
 const created=await db.document.create({data:{id,organizationId:org.id,uploadedById:client.id,title:s.title,category:s.category,status:s.status,description:s.description,complianceScore:s.score,aiSummary:JSON.stringify(s.insights),currentVersionNumber:s.versions,createdAt:new Date(Date.now()-(i+1)*3600000),versions:{create:versions}}})
 await db.auditLog.create({data:{organizationId:org.id,userId:client.id,documentId:created.id,action:`Uploaded v1`,timestamp:new Date(Date.now()-(i+1)*7200000)}})
 if(s.versions>1)await db.auditLog.create({data:{organizationId:org.id,userId:client.id,documentId:created.id,action:`Uploaded v${s.versions}`,timestamp:new Date(Date.now()-3600000)}})
 if(s.status!=='PENDING')await db.auditLog.create({data:{organizationId:org.id,userId:manager.id,documentId:created.id,action:s.status==='APPROVED'?'Approved':'Rejected',timestamp:new Date(Date.now()-1800000)}})
}
console.log('DocMax demo data ready. Client: client@vit.in / DocMax2026! | Manager: manager@vit.in / manager')
await db.$disconnect()
