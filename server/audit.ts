import { db } from './db.js'
import type { Session } from './auth.js'
export const audit = (user: Session, documentId: string, action: string) => db.auditLog.create({ data: { organizationId: user.organizationId, userId: user.sub, documentId, action } })
