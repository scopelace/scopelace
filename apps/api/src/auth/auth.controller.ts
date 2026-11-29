import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AuthService, SESSION_COOKIE, type SessionUser } from './auth.service';
import { readCookie } from './auth.middleware';

/**
 * HttpOnly so page scripts can never read it, SameSite=Strict so no other
 * site can send it. No "Secure" flag: the dashboard is plain http on
 * 127.0.0.1, which never leaves the machine.
 */
function setCookie(res: Response, token: string, maxAgeMs: number) {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${Math.floor(maxAgeMs / 1000)}`);
}

const userOf = (req: Request) => (req as Request & { tlUser?: SessionUser }).tlUser ?? null;

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Get('status')
  status(@Req() req: Request) {
    return this.auth.status(userOf(req));
  }

  @Post('setup')
  async setup(@Body() body: { username?: unknown; password?: unknown }, @Res({ passthrough: true }) res: Response) {
    const s = await this.auth.setup(body);
    setCookie(res, s.token, s.maxAgeMs);
    return { ok: true };
  }

  @Post('login')
  @HttpCode(200)
  async login(@Body() body: { username?: unknown; password?: unknown }, @Res({ passthrough: true }) res: Response) {
    const s = await this.auth.login(body);
    setCookie(res, s.token, s.maxAgeMs);
    return { ok: true };
  }

  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(readCookie(req, SESSION_COOKIE));
    setCookie(res, '', 0);
    return { ok: true };
  }

  @Post('step-up')
  @HttpCode(200)
  stepUp(@Req() req: Request, @Body() body: { password?: unknown; purpose?: unknown }) {
    return this.auth.stepUp(userOf(req)!, body);
  }

  @Post('password')
  @HttpCode(200)
  password(@Req() req: Request, @Body() body: { current?: unknown; next?: unknown }) {
    return this.auth.changePassword(userOf(req)!, body);
  }
}
