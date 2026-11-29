import { describe, expect, it } from 'vitest';
import { endpointOfEntry, graphqlIdentifiers, graphqlOperation, isObjectRoute, changesState } from '../src/index.ts';
import type { HarEntry } from '../src/index.ts';

const post = (body: unknown, url = 'http://127.0.0.1:4300/graphql'): HarEntry =>
  ({
    startedDateTime: '2026-11-20T10:00:00.000Z',
    time: 1,
    request: { method: 'POST', url, httpVersion: 'HTTP/1.1', headers: [], queryString: [], cookies: [], headersSize: -1, bodySize: -1, postData: { mimeType: 'application/json', text: JSON.stringify(body) } },
    response: { status: 200, statusText: 'OK', httpVersion: 'HTTP/1.1', headers: [], cookies: [], content: { size: 0, mimeType: 'application/json', text: '{}' }, redirectURL: '', headersSize: -1, bodySize: -1 },
    cache: {},
    timings: { send: 0, wait: 0, receive: 0 },
  }) as unknown as HarEntry;

describe('GraphQL operations', () => {
  it('names each operation by type and first root field', () => {
    expect(endpointOfEntry(post({ query: 'query Inv($id: ID!) { invoice(id: $id) { id total } }', variables: { id: 'inv_5001' } })).pathTemplate).toBe('/graphql#query.invoice');
    expect(endpointOfEntry(post({ query: 'mutation { setUserRole(userId: "u-402", role: ADMIN) { id role } }' })).pathTemplate).toBe('/graphql#mutation.setUserRole');
    expect(endpointOfEntry(post({ query: '{ me { id } }' })).pathTemplate).toBe('/graphql#query.me');
    expect(endpointOfEntry(post({ query: '{ __schema { types { name } } }' })).pathTemplate).toBe('/graphql#query.introspection');
  });

  it('sees aliases and batching', () => {
    const op = graphqlOperation(post({ query: 'mutation { a: login(email: "x", password: "1") { token } b: login(email: "x", password: "2") { token } }' }));
    expect(op).toMatchObject({ type: 'mutation', field: 'login', rootFields: 2 });
    expect(graphqlOperation(post([{ query: '{ me { id } }' }, { query: '{ me { id } }' }]))?.field).toBe('me');
  });

  it('leaves ordinary JSON APIs alone', () => {
    expect(graphqlOperation(post({ name: 'x' }, 'http://h/api/items'))).toBeNull();
    expect(endpointOfEntry(post({ query: 'shoes' }, 'http://h/api/search')).pathTemplate).toBe('/api/search');
  });

  it('finds object IDs in variables and inline arguments', () => {
    expect(graphqlIdentifiers(post({ query: 'query($id: ID!) { invoice(id: $id) { id } }', variables: { id: 'inv_5001' } }))).toEqual(['inv_5001']);
    expect(graphqlIdentifiers(post({ query: '{ user(userId: "u-402") { id } post(id: 7001) { id } }' })).sort()).toEqual(['7001', 'u-402']);
  });

  it('knows object routes and state changes for GraphQL', () => {
    expect(isObjectRoute('/graphql#query.invoice', ['query', 'variables', 'variables.id'])).toBe(true);
    expect(isObjectRoute('/graphql#query.me', ['query'])).toBe(false);
    expect(changesState('POST', '/graphql#query.invoice')).toBe(false);
    expect(changesState('POST', '/graphql#mutation.login')).toBe(true);
  });
});
