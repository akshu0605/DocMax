import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '../generated/prisma/client.js'

const connectionString=process.env.DATABASE_URL
if(!connectionString&&process.env.NODE_ENV==='production')throw new Error('DATABASE_URL must contain the PostgreSQL connection string.')
const adapter=new PrismaPg({connectionString:connectionString||'postgresql://postgres:postgres@127.0.0.1:5432/docmax'})

export const db=new PrismaClient({adapter})
