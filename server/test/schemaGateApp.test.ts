import { describe, expect, it } from 'vitest'
import request from 'supertest'
import { makeTestApp, memoryDb, seedUserWithSession, TEST_CONFIG } from './helpers.js'

const gated = { ...TEST_CONFIG, REQUIRE_SCHEMA: 3 }

describe('the schema gate on the API', () => {
  it('lets every write through when it is off', async () => {
    const db = memoryDb()
    const app = makeTestApp(db)
    const { cookie } = seedUserWithSession(db)
    const res = await request(app)
      .put('/api/inventories/SOR')
      .set('Cookie', cookie)
      .set('If-Match', '0')
      .send({ data: { 42: 2 } })
    expect(res.status).toBe(200)
  })

  it('refuses an inventory write from a client that does not send the schema', async () => {
    const db = memoryDb()
    const app = makeTestApp(db, gated)
    const { cookie } = seedUserWithSession(db)
    const res = await request(app)
      .put('/api/inventories/SOR')
      .set('Cookie', cookie)
      .set('If-Match', '0')
      .send({ data: { 42: 2 } })
    expect(res.status).toBe(426)
    expect(res.body).toEqual({ error: 'client_outdated', required: 3 })
    const list = await request(app).get('/api/inventories').set('Cookie', cookie)
    expect(list.body).toEqual({ sets: {} })
  })

  it('refuses a deck write from an older schema, and keeps the stored copy', async () => {
    const db = memoryDb()
    const app = makeTestApp(db, gated)
    const { cookie } = seedUserWithSession(db)
    const res = await request(app)
      .put('/api/decks')
      .set('Cookie', cookie)
      .set('If-Match', '0')
      .set('x-swu-schema', '2')
      .send({ data: { customDecks: [], preconOwnership: {} } })
    expect(res.status).toBe(426)
  })

  it('accepts writes from a current client, and an unknown key rides along untouched', async () => {
    const db = memoryDb()
    const app = makeTestApp(db, gated)
    const { cookie } = seedUserWithSession(db)
    const res = await request(app)
      .put('/api/inventories/SOR')
      .set('Cookie', cookie)
      .set('If-Match', '0')
      .set('x-swu-schema', '3')
      .send({ data: { '042': 2, '042@unhoused': 1 } })
    expect(res.status).toBe(200)
    const list = await request(app).get('/api/inventories').set('Cookie', cookie)
    expect(list.body.sets.SOR.data).toEqual({ '042': 2, '042@unhoused': 1 })
  })

  it('never refuses a read', async () => {
    const db = memoryDb()
    const app = makeTestApp(db, gated)
    const { cookie } = seedUserWithSession(db)
    expect((await request(app).get('/api/inventories').set('Cookie', cookie)).status).toBe(200)
    expect((await request(app).get('/api/decks').set('Cookie', cookie)).status).toBe(200)
  })
})
