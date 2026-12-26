import { CanActivate, ExecutionContext, Injectable, createParamDecorator } from '@nestjs/common';
import type { Request } from 'express';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { z } from 'zod';
import { config } from './config.js';
import type { User } from './database.js';
import { Problem } from './problem.js';

const keys = createRemoteJWKSet(new URL(`${config.AUTH_ISSUER}/.well-known/jwks.json`));
const claims = z.object({ sub: z.uuid(), email: z.email() });

/** Checks the login on every request. The person's identity only ever comes from here. */
@Injectable()
export class SignedIn implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request & { user?: User }>();
    const token = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1];
    try {
      const { payload } = await jwtVerify(token ?? '', keys, {
        issuer: config.AUTH_ISSUER, audience: config.AUTH_AUDIENCE, algorithms: ['ES256', 'RS256'],
      });
      const { sub, email } = claims.parse(payload);
      request.user = { id: sub, email: email.toLowerCase() };
      return true;
    } catch {
      throw new Problem(401, 'LOG_IN', 'Please log in again.');
    }
  }
}

export const CurrentUser = createParamDecorator((_: unknown, context: ExecutionContext) =>
  context.switchToHttp().getRequest<Request & { user: User }>().user);
