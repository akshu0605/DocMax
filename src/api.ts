import axios from 'axios'
export const api = axios.create({ baseURL: '/api' })
api.interceptors.request.use(config => { const token = localStorage.getItem('docmax-token'); if (token) config.headers.Authorization = `Bearer ${token}`; return config })
export type User = { id:string; fullName:string; email:string; role:'CLIENT'|'MANAGER'; organizationId:string }
export type Doc = { id:string; title:string; category:string; description:string; status:'PENDING'|'APPROVED'|'REJECTED'; complianceScore:number|null; aiSummary:string|null; managerComment:string|null; currentVersionNumber:number; createdAt:string; updatedAt:string; uploadedBy:{fullName:string}; versions:{id:string;versionNumber:number;fileName:string;fileSize:number|string;fileUrl:string;uploadedAt:string;uploadedBy:{fullName:string}}[]; auditLogs:{id:string;action:string;timestamp:string;user:{fullName:string;role:string}}[] }
export const messageOf = (e:unknown) => axios.isAxiosError(e) ? e.response?.data?.error || 'Could not connect to DocMax. Check that the API is running.' : 'Something went wrong. Please try again.'
