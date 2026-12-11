import type { RequestHandler } from 'express'

/** The data format this build of the app writes. Bump it when old clients must not write. */
export const CURRENT_SCHEMA = 3

/**
 * Turns away writes from a client older than `required`.
 *
 * The app sends `x-swu-schema` with every sync write. A device running an old build does
 * not, and it would misread newer data (an "@unhoused" key it has never heard of) and could
 * write back a copy that drops it. Refusing its writes with 426 keeps what the server holds
 * safe; the device keeps its own copy and its queue, and syncs again once it has updated.
 * Reads are never refused. A `required` of 0 turns the gate off.
 */
export function requireSchema(required: number): RequestHandler {
  return (req, res, next) => {
    if (required <= 0 || req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next()
      return
    }
    const sent = Number(req.header('x-swu-schema'))
    if (Number.isInteger(sent) && sent >= required) {
      next()
      return
    }
    res.status(426).json({ error: 'client_outdated', required })
  }
}
