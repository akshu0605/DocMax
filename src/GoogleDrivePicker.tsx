import { useEffect, useState } from 'react'
import { Cloud, LoaderCircle } from 'lucide-react'

declare global { interface Window { gapi?:any; google?:any } }
type Props={onFile:(file:File)=>void;notify:(message:string,kind?:'ok'|'bad')=>void;busy?:boolean}
const apiKey=(import.meta as any).env.VITE_GOOGLE_API_KEY as string|undefined
const clientId=(import.meta as any).env.VITE_GOOGLE_CLIENT_ID as string|undefined
const appId=(import.meta as any).env.VITE_GOOGLE_APP_ID as string|undefined
let loadPromise:Promise<void>|null=null

function loadScript(id:string,src:string){
  const existing=document.getElementById(id) as HTMLScriptElement|null
  if(existing?.dataset.loaded==='true')return Promise.resolve()
  return new Promise<void>((resolve,reject)=>{
    const script=existing||document.createElement('script')
    script.id=id;script.src=src;script.async=true;script.defer=true
    script.onload=()=>{script.dataset.loaded='true';resolve()}
    script.onerror=()=>reject(new Error('Google Drive could not be loaded. Check network or API settings.'))
    if(!existing)document.head.appendChild(script)
  })
}
function loadGoogle(){
  if(!loadPromise)loadPromise=Promise.all([loadScript('docmax-google-api','https://apis.google.com/js/api.js'),loadScript('docmax-google-identity','https://accounts.google.com/gsi/client')]).then(()=>new Promise<void>((resolve,reject)=>window.gapi.load('picker',{callback:resolve,onerror:()=>reject(new Error('Google Picker failed to load.'))})))
  return loadPromise
}
const driveError=async(response:Response)=>{try{const data=await response.json();return data?.error?.message||`Google Drive returned ${response.status}.`}catch{return `Google Drive returned ${response.status}.`}}

export default function GoogleDrivePicker({onFile,notify,busy=false}:Props){
  const [ready,setReady]=useState(false),[loading,setLoading]=useState(false)
  const configured=Boolean(apiKey&&clientId&&appId)
  useEffect(()=>{if(configured)loadGoogle().then(()=>setReady(true)).catch(e=>notify(e.message,'bad'))},[configured])
  async function openPicker(){
    if(!configured||!ready)return
    setLoading(true)
    try{
      const pickerApi=window.google.picker,oauth=window.google.accounts.oauth2
      const tokenClient=oauth.initTokenClient({client_id:clientId,scope:'https://www.googleapis.com/auth/drive.file',callback:async(response:any)=>{
        if(response.error){setLoading(false);notify('Google Drive access was not granted.','bad');return}
        const picker=new pickerApi.PickerBuilder().addView(new pickerApi.DocsView(pickerApi.ViewId.DOCS).setIncludeFolders(false).setMimeTypes('application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,application/vnd.google-apps.document,application/vnd.google-apps.spreadsheet,application/vnd.google-apps.presentation')).setDeveloperKey(apiKey).setAppId(appId).setOAuthToken(response.access_token).setOrigin(window.location.origin).setCallback(async(data:any)=>{
          if(data.action===pickerApi.Action.CANCEL){setLoading(false);return}
          if(data.action!==pickerApi.Action.PICKED){setLoading(false);return}
          try{
            const picked=data.docs?.[0]
            if(!picked?.id)throw new Error('Google Drive did not return a file.')
            const headers={Authorization:`Bearer ${response.access_token}`}
            const metaResponse=await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(picked.id)}?fields=name,mimeType,size,capabilities(canDownload)`,{headers})
            if(!metaResponse.ok)throw new Error(await driveError(metaResponse))
            const meta=await metaResponse.json() as {name:string;mimeType:string;size?:string;capabilities?:{canDownload?:boolean}}
            if(meta.capabilities?.canDownload===false)throw new Error('This Drive file owner does not allow downloads.')
            const native=meta.mimeType.startsWith('application/vnd.google-apps.')
            let name=meta.name,contentType=meta.mimeType,url=`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(picked.id)}?alt=media`
            if(native){
              if(!['application/vnd.google-apps.document','application/vnd.google-apps.spreadsheet','application/vnd.google-apps.presentation'].includes(meta.mimeType))throw new Error('This Google Workspace file type cannot be imported. Choose a Doc, Sheet, Slide, PDF, DOCX, or TXT file.')
              name=`${name.replace(/\.[^.]+$/,'')}.pdf`;contentType='application/pdf';url=`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(picked.id)}/export?mimeType=application%2Fpdf`
            }else if(!['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain'].includes(meta.mimeType))throw new Error('Choose a PDF, DOCX, TXT, or Google Doc/Sheet/Slide file.')
            if(!native&&Number(meta.size)>20*1024*1024)throw new Error('This file is larger than the 20 MB upload limit.')
            const fileResponse=await fetch(url,{headers})
            if(!fileResponse.ok)throw new Error(await driveError(fileResponse))
            const blob=await fileResponse.blob()
            if(blob.size>20*1024*1024)throw new Error('This file is larger than the 20 MB upload limit.')
            const safeName=name.replace(/[\\/:*?"<>|]/g,'_')
            onFile(new File([blob],safeName,{type:contentType||blob.type||'application/octet-stream'}))
            notify('Drive file is ready to upload.')
          }catch(error){notify(error instanceof Error?error.message:'Could not import this Drive file.','bad')}
          finally{setLoading(false)}
        }).build()
        picker.setVisible(true)
      }})
      tokenClient.requestAccessToken({prompt:'consent'})
    }catch(error){setLoading(false);notify(error instanceof Error?error.message:'Could not open Google Drive.','bad')}
  }
  return <div className="drive-picker-control"><button type="button" className="btn btn-white drive-picker-button" onClick={openPicker} disabled={!configured||!ready||busy||loading}>{loading?<LoaderCircle className="drive-spinner" size={15}/>:<Cloud size={15}/>} {loading?'Opening Google Drive…':configured?'Choose from Google Drive':'Google Drive not configured'}</button>{!configured&&<small>Set the Google API key, OAuth client ID, and Cloud project number to enable Drive import.</small>}</div>
}
