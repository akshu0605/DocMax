import nodemailer from 'nodemailer'

const config=()=>{
  const host=process.env.SMTP_HOST,from=process.env.SMTP_FROM
  if(!host||!from)throw new Error('Email delivery is not configured. Set SMTP_HOST and SMTP_FROM.')
  const port=Number(process.env.SMTP_PORT||587)
  return {host,port,secure:process.env.SMTP_SECURE==='true',auth:process.env.SMTP_USER?{user:process.env.SMTP_USER,pass:process.env.SMTP_PASSWORD||''}:undefined,from}
}
const escapeHtml=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))
const appUrl=()=>process.env.APP_URL||process.env.CLIENT_ORIGIN||'http://localhost:5173'
const send=async(to:string,subject:string,text:string,html:string)=>{
  const c=config(),transporter=nodemailer.createTransport({host:c.host,port:c.port,secure:c.secure,auth:c.auth})
  await transporter.sendMail({from:c.from,to,subject,text,html})
}

export async function sendClientInvitation(to:string,managerName:string,teamName:string,inviteUrl:string){
  const manager=escapeHtml(managerName),team=escapeHtml(teamName),url=escapeHtml(inviteUrl)
  await send(to,`${managerName} invited you to DocMax`,`${managerName} invited you to join ${teamName} on DocMax as a Client. Accept your invitation: ${inviteUrl}\n\nThis link expires in 7 days. If you weren't expecting it, you can ignore this email.`, `<p>${manager} invited you to join <strong>${team}</strong> on DocMax as a Client.</p><p><a href="${url}">Accept invitation</a></p><p>This link expires in 7 days. If you weren't expecting it, you can ignore this email.</p>`)
}

export async function sendReviewRequest(to:string,clientName:string,title:string,reviewUrl:string){
  await send(to,`New document awaiting review: ${title}`,`${clientName} submitted “${title}” for your review in DocMax. Open the assigned request: ${reviewUrl}`,`<p>${escapeHtml(clientName)} submitted <strong>${escapeHtml(title)}</strong> for your review in DocMax.</p><p><a href="${escapeHtml(reviewUrl)}">Open review request</a></p>`)
}

export async function sendDecisionNotice(to:string,managerName:string,title:string,status:'APPROVED'|'REJECTED',reviewUrl:string){
  const result=status==='APPROVED'?'approved':'sent back with a review note'
  await send(to,`Document ${result}: ${title}`,`${managerName} ${result} “${title}” in DocMax. View the document and any feedback: ${reviewUrl}`,`<p>${escapeHtml(managerName)} ${result} <strong>${escapeHtml(title)}</strong> in DocMax.</p><p><a href="${escapeHtml(reviewUrl)}">View document and feedback</a></p>`)
}
