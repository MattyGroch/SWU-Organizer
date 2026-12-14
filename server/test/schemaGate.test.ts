import express from 'express'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { requireSchema } from '../src/schemaGate.js'

// The gate on its own, with no database: a stand-in route behind it.
function appWith(required: number) {
  const app = express()
  app.use(requireSchema(required))
  app.all('/x', (_req, res) => void res.json({ ok: true }))
  return app
}

describe('requireSchema', () => {
  it('lets everything through when it is off', async () => {
    expect((await request(appWith(0)).put('/x')).status).toBe(200)
  })

  it('refuses a write that sends no schema, or an older one', async () => {
    const app = appWith(3)
    const none = await request(app).put('/x')
    expect(none.status).toBe(426)
    expect(none.body).toEqual({ error: 'client_outdated', required: 3 })
    expect((await request(app).put('/x').set('x-swu-schema', '2')).status).toBe(426)
    expect((await request(app).put('/x').set('x-swu-schema', 'abc')).status).toBe(426)
    expect((await request(app).post('/x')).status).toBe(426)
  })

  it('accepts a write that sends the required schema or newer', async () => {
    const app = appWith(3)
    expect((await request(app).put('/x').set('x-swu-schema', '3')).status).toBe(200)
    expect((await request(app).put('/x').set('x-swu-schema', '4')).status).toBe(200)
  })

  it('turns away a build one format behind when the gate is at 5', async () => {
    const app = appWith(5)
    expect((await request(app).put('/x').set('x-swu-schema', '4')).status).toBe(426)
    expect((await request(app).put('/x').set('x-swu-schema', '5')).status).toBe(200)
  })

  it('never refuses a read', async () => {
    const app = appWith(3)
    expect((await request(app).get('/x')).status).toBe(200)
    expect((await request(app).head('/x')).status).toBe(200)
  })
})
