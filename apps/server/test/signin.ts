import type { FastifyInstance } from 'fastify';

export const ADMIN_NAME = 'Admin';
export const ADMIN_PASSWORD = 'admin-password-1';

export interface SignInBody {
  error?: string;
  account: { id: string; name: string; isAdmin: boolean; mustChangePassword: boolean };
  device: { id: string; name: string; current: boolean };
}

const cookieOf = (res: { cookies: { name: string; value: string }[] }) => {
  const c = res.cookies.find((x) => x.name === 'pd_session');
  return c ? `pd_session=${c.value}` : '';
};

/** Makes the first admin from the old shared password (the way a real first start does) and returns the session cookie. */
export async function setUpAdmin(app: FastifyInstance, bootstrapPassword: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/setup',
    payload: { bootstrapPassword, name: ADMIN_NAME, password: ADMIN_PASSWORD },
  });
  if (res.statusCode !== 201) throw new Error(`setup failed: ${res.body}`);
  return cookieOf(res);
}

/** Signs in as an existing account and returns the cookie ('' when refused). */
export async function signInAs(
  app: FastifyInstance,
  name: string,
  password: string,
  extra: { ip?: string; cookie?: string } = {},
): Promise<{ status: number; cookie: string; body: SignInBody }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/login',
    payload: { name, password },
    remoteAddress: extra.ip,
    headers: extra.cookie ? { cookie: extra.cookie } : {},
  });
  return { status: res.statusCode, cookie: cookieOf(res), body: res.json() as SignInBody };
}
