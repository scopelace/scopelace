import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { DUMMY_HASH_PROMISE, hashPassword, passwordProblem, verifyPassword } from './password';

export const SESSION_COOKIE = 'sl_session';
/** Signed out after this long without activity. */
export const IDLE_MS = 12 * 60 * 60 * 1000;
/** Signed out after this long whatever happens. */
export const ABSOLUTE_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_FAILS = 5;
export const LOCK_MS = 15 * 60 * 1000;
const USERNAME = /^[A-Za-z0-9._-]{3,32}$/;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export interface SessionUser {
  id: string;
  username: string;
  sessionId: string;
  /** Until when sensitive actions are allowed without asking for the password again. */
  stepUpUntil: Date | null;
}

/** How long one password confirmation unlocks sensitive actions. */
export const STEP_UP_MS = 5 * 60 * 1000;

/**
 * Local accounts for the dashboard. The first visit creates the owner
 * account; after that every browser signs in. A session is a random cookie
 * value; the database keeps only its SHA-256, so a copied database cannot be
 * used to sign in.
 */
@Injectable()
export class AuthService {
  /** Login attempts in the last minute, across all accounts. */
  private attempts: number[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async status(user: SessionUser | null) {
    const users = await this.prisma.user.count();
    return { setupRequired: users === 0, authenticated: Boolean(user), ...(user && { username: user.username }) };
  }

  /** Creates the first account. Refused once any account exists. */
  async setup(body: { username?: unknown; password?: unknown }) {
    const username = this.checkUsername(body?.username);
    const problem = passwordProblem(body?.password, username);
    if (problem) throw new BadRequestException(problem);
    const passwordHash = await hashPassword(body.password as string);
    const user = await this.prisma.$transaction(async (tx) => {
      if ((await tx.user.count()) > 0) throw new ConflictException('An account already exists. Sign in instead.');
      return tx.user.create({ data: { username, passwordHash } });
    });
    await this.audit.record({ action: 'auth.setup', targetType: 'user', targetId: user.id, detail: { username } });
    return this.startSession(user.id);
  }

  async login(body: { username?: unknown; password?: unknown }) {
    this.throttle();
    const username = typeof body?.username === 'string' ? body.username.trim() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const user = username ? await this.prisma.user.findUnique({ where: { username } }) : null;
    const now = new Date();
    if (user?.lockedUntil && user.lockedUntil > now) {
      const minutes = Math.ceil((user.lockedUntil.getTime() - now.getTime()) / 60_000);
      throw new HttpException(`Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const ok = await verifyPassword(password, user?.passwordHash ?? (await DUMMY_HASH_PROMISE));
    if (!user || !ok) {
      if (user) await this.wrongPassword(user, now);
      await this.audit.record({ action: 'auth.login-failed', targetType: 'user', targetId: user?.id ?? 'unknown' });
      // One message for both cases, so the screen does not reveal which usernames exist.
      throw new UnauthorizedException('Wrong username or password');
    }
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: now } });
    await this.audit.record({ action: 'auth.login', targetType: 'user', targetId: user.id });
    return this.startSession(user.id);
  }

  async logout(token: string | undefined) {
    if (!token) return;
    const id = sha256(token);
    const s = await this.prisma.session.findUnique({ where: { id } });
    if (!s) return;
    await this.prisma.session.delete({ where: { id } });
    await this.audit.record({ action: 'auth.logout', targetType: 'user', targetId: s.userId });
  }

  /** Looks up the signed-in user for a cookie value, sliding the idle timer. */
  async resolve(token: string | undefined): Promise<SessionUser | null> {
    if (!token || token.length > 100) return null;
    const id = sha256(token);
    const s = await this.prisma.session.findUnique({ where: { id }, include: { user: { select: { id: true, username: true } } } });
    if (!s) return null;
    const now = Date.now();
    if (s.expiresAt.getTime() <= now || s.lastSeenAt.getTime() + IDLE_MS <= now) {
      await this.prisma.session.delete({ where: { id } }).catch(() => undefined);
      return null;
    }
    if (now - s.lastSeenAt.getTime() > 60_000) {
      await this.prisma.session.update({ where: { id }, data: { lastSeenAt: new Date(now) } }).catch(() => undefined);
    }
    return { id: s.user.id, username: s.user.username, sessionId: id, stepUpUntil: s.stepUpUntil };
  }

  /**
   * Step-up: the password again, for this session only, before a sensitive
   * action (anything that leaves the machine, turns safety off, or changes
   * scope or credentials). Wrong answers count toward the lockout.
   */
  async stepUp(user: SessionUser, body: { password?: unknown; purpose?: unknown }) {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const now = new Date();
    if (row.lockedUntil && row.lockedUntil > now) throw new HttpException('Too many wrong passwords. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
    const purpose = typeof body?.purpose === 'string' ? body.purpose.slice(0, 80) : 'unspecified';
    if (typeof body?.password !== 'string' || !(await verifyPassword(body.password, row.passwordHash))) {
      await this.wrongPassword(row, now);
      await this.audit.record({ action: 'auth.step-up-failed', targetType: 'user', targetId: user.id, detail: { purpose } });
      throw new UnauthorizedException('Wrong password');
    }
    const until = new Date(now.getTime() + STEP_UP_MS);
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0 } });
    await this.prisma.session.update({ where: { id: user.sessionId }, data: { stepUpUntil: until } });
    await this.audit.record({ action: 'auth.step-up', targetType: 'user', targetId: user.id, detail: { purpose, until: until.toISOString() } });
    return { ok: true, until };
  }

  /**
   * Changes the password and signs out every other browser. A wrong current
   * password counts toward the lockout, as at sign-in and step-up, so a
   * session left open cannot be used to guess the password.
   */
  async changePassword(user: SessionUser, body: { current?: unknown; next?: unknown }) {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const now = new Date();
    if (row.lockedUntil && row.lockedUntil > now) throw new HttpException('Too many wrong passwords. Try again later.', HttpStatus.TOO_MANY_REQUESTS);
    if (typeof body?.current !== 'string' || !(await verifyPassword(body.current, row.passwordHash))) {
      await this.wrongPassword(row, now);
      await this.audit.record({ action: 'auth.password-change-failed', targetType: 'user', targetId: user.id });
      throw new BadRequestException('The current password is wrong');
    }
    const problem = passwordProblem(body?.next, row.username);
    if (problem) throw new BadRequestException(problem);
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(body.next as string), failedLogins: 0 } });
    const { count } = await this.prisma.session.deleteMany({ where: { userId: user.id, NOT: { id: user.sessionId } } });
    await this.audit.record({ action: 'auth.password-changed', targetType: 'user', targetId: user.id, detail: { otherSessionsEnded: count } });
    return { ok: true, otherSessionsEnded: count };
  }

  /** One more wrong password for this account; the fifth locks it for LOCK_MS. */
  private async wrongPassword(row: { id: string; failedLogins: number }, now: Date) {
    const fails = row.failedLogins + 1;
    await this.prisma.user.update({
      where: { id: row.id },
      data: fails >= MAX_FAILS ? { failedLogins: 0, lockedUntil: new Date(now.getTime() + LOCK_MS) } : { failedLogins: fails },
    });
    if (fails >= MAX_FAILS) await this.audit.record({ action: 'auth.locked', targetType: 'user', targetId: row.id });
  }

  private async startSession(userId: string) {
    const token = randomBytes(32).toString('base64url');
    const now = Date.now();
    await this.prisma.session.deleteMany({ where: { userId, expiresAt: { lte: new Date(now) } } });
    await this.prisma.session.create({ data: { id: sha256(token), userId, expiresAt: new Date(now + ABSOLUTE_MS) } });
    return { token, maxAgeMs: ABSOLUTE_MS };
  }

  private checkUsername(raw: unknown): string {
    if (typeof raw !== 'string' || !USERNAME.test(raw.trim())) {
      throw new BadRequestException('Username: 3 to 32 letters, digits, dots, dashes or underscores');
    }
    return raw.trim();
  }

  /** Twenty login attempts a minute in total; enough for a person, too few for guessing. */
  private throttle() {
    const now = Date.now();
    this.attempts = this.attempts.filter((t) => now - t < 60_000);
    if (this.attempts.length >= 20) throw new HttpException('Too many sign-in attempts. Wait a minute.', HttpStatus.TOO_MANY_REQUESTS);
    this.attempts.push(now);
  }
}
