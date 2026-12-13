import 'dotenv/config'
import { PrismaClient } from '../generated/prisma/client.js'
import { PrismaPg } from '@prisma/adapter-pg'
import bcrypt from 'bcryptjs'
import fs from 'node:fs/promises'
import path from 'node:path'

const connectionString=process.env.DATABASE_URL
if(!connectionString)throw new Error('DATABASE_URL must contain the PostgreSQL connection string.')
const db=new PrismaClient({adapter:new PrismaPg({connectionString})})
