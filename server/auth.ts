import type { Request, Response, NextFunction } from 'express'
import jwt from 'jsonwebtoken'
export type Session = { sub: string; organizationId: string; role: 'CLIENT' | 'MANAGER'; fullName: string; email: string }
declare global { namespace Express { interface Request { user?: Session } } }
const secret = () => {
  const value = process.env.JWT_SECRET
  if (value && value.length >= 32) return value
  if (process.env.NODE_ENV !== 'production' && !process.env.DATABASE_URL) return 'docmax-local-demo-only-secret-change-before-deployment'
  throw new Error('JWT_SECRET must contain at least 32 characters')
}
export const makeToken = (session: Session) => jwt.sign(session, secret(), { expiresIn: '8h', issuer: 'docmax' })
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '')
  if (!token) return res.status(401).json({ error: 'Please sign in to continue.' })
  try { req.user = jwt.verify(token, secret(), { issuer: 'docmax' }) as Session; next() }
  catch { return res.status(401).json({ error: 'Your session has expired. Please sign in again.' }) }
}
export function allow(...roles: Session['role'][]) { return (req: Request, res: Response, next: NextFunction) => req.user && roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'You do not have permission to do that.' }) }
