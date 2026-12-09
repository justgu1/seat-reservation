import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApiApp } from '../../src/app';
import { mongoUri } from '../support/mongo';
import { startApi, type TestApi } from '../support/api';

const valid = { name: 'Rock in Rio', startsAt: '2027-09-01T20:00:00Z', rows: 1, seatsPerRow: 3 };

interface EventBody {
  id: string;
  name: string;
  startsAt: string;
  version: number;
  seats: { total: number; available: number; held: number; sold: number };
}

describe('editing an event', () => {
  let api: TestApi;
  const create = async () =>
    (await api.http().post('/events').send(valid).expect(201)).body as EventBody;
  const patch = (id: string, ifMatch: string | undefined, body: unknown = { name: 'Novo' }) => {
    const pending = api.http().patch(`/events/${id}`);
    return (ifMatch === undefined ? pending : pending.set('If-Match', ifMatch)).send(
      body as object,
    );
  };
  const expectError = (res: request.Response, status: number, code: string) => {
    expect({ status: res.status, body: res.body as unknown }).toEqual({
      status,
      body: { code, message: expect.any(String) as string },
    });
  };

  beforeAll(async () => {
    api = await startApi();
  }, 180_000);
  afterAll(async () => {
    await api.stop();
  });

  it('answers 200 with the new version, the new ETag and the edited fields', async () => {
    const event = await create();

    const res = await patch(event.id, '"1"', { name: 'Lollapalooza' });

    expect(res.status).toBe(200);
    expect(res.headers.etag).toBe('"2"');
    expect(res.body).toEqual({ ...event, name: 'Lollapalooza', version: 2 });
  });

  it('edits only the date, only the name, or both, leaving the rest untouched', async () => {
    const event = await create();

    const edit = async (ifMatch: string, body: object) =>
      (await patch(event.id, ifMatch, body)).body as EventBody;
    const date = await edit('"1"', { startsAt: '2028-01-02T03:04:05Z' });
    const name = await edit('"2"', { name: 'B' });
    const both = await edit('"3"', { name: 'C', startsAt: '2029-01-01T00:00:00Z' });

    expect(date).toEqual({ ...event, startsAt: '2028-01-02T03:04:05.000Z', version: 2 });
    expect(name).toEqual({ ...event, startsAt: '2028-01-02T03:04:05.000Z', name: 'B', version: 3 });
    expect(both).toEqual({ ...event, startsAt: '2029-01-01T00:00:00.000Z', name: 'C', version: 4 });
  });

  it('shows the edit to the next reader, with the same ETag', async () => {
    const event = await create();
    await patch(event.id, '"1"', { name: 'Lollapalooza' }).expect(200);

    const res = await api.http().get(`/events/${event.id}`).expect(200);

    expect(res.headers.etag).toBe('"2"');
    expect((res.body as EventBody).name).toBe('Lollapalooza');
  });

  it('accepts the ETag of the previous answer, chaining edits', async () => {
    const event = await create();

    const first = await patch(event.id, '"1"', { name: 'A' });
    const second = await patch(event.id, String(first.headers.etag), { name: 'B' });

    expect(second.status).toBe(200);
    expect((second.body as EventBody).version).toBe(3);
  });

  it('answers 412 VERSION_MISMATCH for an old version and changes nothing', async () => {
    const event = await create();
    await patch(event.id, '"1"').expect(200);

    const res = await patch(event.id, '"1"', { name: 'Perdida' });

    expectError(res, 412, 'VERSION_MISMATCH');
    const current = (await api.http().get(`/events/${event.id}`)).body as EventBody;
    expect({ name: current.name, version: current.version }).toEqual({ name: 'Novo', version: 2 });
  });

  it('tells the current version in the 412 message', async () => {
    const event = await create();
    await patch(event.id, '"1"').expect(200);

    const res = await patch(event.id, '"1"');

    expect(res.body).toEqual({ code: 'VERSION_MISMATCH', message: 'Versão atual é 2' });
  });

  it('answers 400 for a body that is not JSON, which Express refuses before the checks', async () => {
    const event = await create();

    const res = await api
      .http()
      .patch(`/events/${event.id}`)
      .set('If-Match', '"1"')
      .set('Content-Type', 'application/json')
      .send('{bad json');

    expectError(res, 400, 'VALIDATION_ERROR');
  });

  it('answers 412 for a version that was never reached', async () => {
    const event = await create();

    expectError(await patch(event.id, '"7"'), 412, 'VERSION_MISMATCH');
  });

  it('never changes the version because of a seat change', async () => {
    const event = await create();
    await api.client
      .db()
      .collection('seats')
      .updateMany({}, { $set: { status: 'HELD' } });

    expect((await patch(event.id, '"1"')).status).toBe(200);
  });

  describe('order of the checks: 428, 400, 404, 412', () => {
    it('answers 428 PRECONDITION_REQUIRED without If-Match, before anything else', async () => {
      const event = await create();

      expectError(await patch(event.id, undefined), 428, 'PRECONDITION_REQUIRED');
      expectError(await patch(event.id, undefined, {}), 428, 'PRECONDITION_REQUIRED');
      expectError(await patch('not-an-id', undefined, {}), 428, 'PRECONDITION_REQUIRED');
    });

    it.each(['1', '"abc"', '"-1"', '"1.5"', '"01"', 'W/"1"', '"1", "2"', '*', '""'])(
      'answers 400 for the If-Match %s, before the event is looked up',
      async (ifMatch) => {
        const event = await create();

        expectError(await patch(event.id, ifMatch), 400, 'VALIDATION_ERROR');
        expectError(await patch('0198-nope', ifMatch), 400, 'VALIDATION_ERROR');
      },
    );

    it.each([
      ['no field', {}],
      ['an unknown field', { name: 'x', rows: 5 }],
      ['an empty name', { name: '' }],
      ['a name over 200 characters', { name: 'x'.repeat(201) }],
      ['a date that is not a date-time', { startsAt: '2027-09-01' }],
      ['a name that is not a string', { name: 7 }],
      ['a body that is not an object', ['x']],
    ])('answers 400 for %s, before the event is looked up', async (_case, body) => {
      const event = await create();

      expectError(await patch(event.id, '"1"', body), 400, 'VALIDATION_ERROR');
      expectError(await patch('0198-nope', '"1"', body), 400, 'VALIDATION_ERROR');
    });

    it('answers 404 for an event that does not exist, whatever the id, before 412', async () => {
      const missing = '01930000-0000-7000-8000-000000000000';

      expectError(await patch(missing, '"1"'), 404, 'NOT_FOUND');
      expectError(await patch(missing, '"99"'), 404, 'NOT_FOUND');
      expectError(await patch('0198-nope', '"1"'), 404, 'NOT_FOUND');
    });
  });

  describe('across replicas', () => {
    const extra: INestApplication[] = [];
    afterAll(async () => {
      await Promise.all(extra.map((app) => app.close()));
    });

    it('lets exactly one of many simultaneous edits with the same If-Match win', async () => {
      const uri = mongoUri(api.mongo);
      for (let i = 0; i < 2; i++) {
        const app = await createApiApp({ mongodbUri: uri, port: 0, holdTtlSeconds: 120 });
        await app.init();
        extra.push(app);
      }
      const servers = [api.app, ...extra].map((app) =>
        request(app.getHttpServer() as Parameters<typeof request>[0]),
      );
      const event = await create();

      const results = await Promise.all(
        servers.flatMap((server, replica) =>
          Array.from({ length: 10 }, (_, n) =>
            server
              .patch(`/events/${event.id}`)
              .set('If-Match', '"1"')
              .send({ name: `edit-${String(replica)}-${String(n)}` }),
          ),
        ),
      );

      const statuses = results.map((res) => res.status);
      expect(statuses.filter((status) => status === 200)).toHaveLength(1);
      expect(statuses.filter((status) => status === 412)).toHaveLength(29);
      const current = (await api.http().get(`/events/${event.id}`)).body as EventBody;
      expect(current.version).toBe(2);
      const winner = results.find((res) => res.status === 200)?.body as EventBody;
      expect(current.name).toBe(winner.name);
    }, 60_000);
  });
});
