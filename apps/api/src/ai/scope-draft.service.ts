import { BadRequestException, ConflictException, Inject, Injectable } from '@nestjs/common';
import { HostPattern, HeaderName } from '@scopelace/core';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../config';
import { OllamaClient } from './ollama.client';

const MAX_POLICY = 20_000;
const MAX_LIST = 50;

export interface ScopeDraft {
  model: string;
  name: string;
  include: { target: string; inText: boolean }[];
  exclude: { target: string; inText: boolean }[];
  requiredHeaders: { name: string; value: string }[];
  userAgent: string | null;
  maxRequestsPerSecond: number | null;
  notes: string;
  warnings: string[];
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean).slice(0, MAX_LIST) : []);
/** The host part of a target line, for the schema check. */
const hostOf = (t: string) => t.replace(/^[a-z]+:\/\//i, '').split(/[/:]/)[0]!.toLowerCase();

/**
 * Reads a program's policy text with the local model and proposes a scope
 * for the setup wizard. Nothing is saved: the person checks every line
 * against the policy and creates the program themselves. Targets the model
 * returns that do not appear in the text are flagged; invalid ones dropped.
 */
@Injectable()
export class ScopeDraftService {
  constructor(
    private readonly ollama: OllamaClient,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async draft(body: { policy?: unknown }): Promise<ScopeDraft> {
    const policy = str(body?.policy, MAX_POLICY);
    if (policy.length < 40) throw new BadRequestException('Paste the program’s policy or scope text (at least a few lines)');
    const system = [
      'You read a bug bounty or vulnerability disclosure program policy and extract its scope for a research tool.',
      'Answer with ONE JSON object and nothing else:',
      '{"name": "program name", "include": ["in-scope targets"], "exclude": ["out-of-scope targets"],',
      ' "requiredHeaders": [{"name": "header", "value": "value"}], "userAgent": "required User-Agent or empty",',
      ' "maxRequestsPerSecond": number or null, "notes": "other testing rules, one short line each"}',
      'Targets: copy hostnames, wildcards (*.example.com) and URLs exactly as written in the policy. Do not invent, guess or expand targets.',
      'Mobile apps, source repositories and anything that is not a web host go into notes, not include.',
      'If a header value contains a placeholder such as <your username>, keep the placeholder.',
      'Rate limits: convert to requests per second (e.g. 300 per minute = 5).',
    ].join('\n');
    const model = this.config.models.triage;
    let content: string;
    try {
      content = (await this.ollama.chat(model, system, policy)).content;
    } catch (e) {
      throw new ConflictException(`The local model is not reachable (${(e as Error).message}). Start Ollama, or fill in the steps by hand.`);
    }
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)) as Record<string, unknown>;
    } catch {
      throw new ConflictException('The local model did not answer with JSON. Try again, or fill in the steps by hand.');
    }
    const warnings: string[] = [];
    const text = policy.toLowerCase();
    const targets = (v: unknown, kind: string) =>
      list(v).flatMap((t) => {
        const host = hostOf(t);
        if (!HostPattern.safeParse(host).success) {
          warnings.push(`Dropped ${kind} "${t}": not a host ScopeLace can match.`);
          return [];
        }
        const inText = text.includes(host.replace(/^\*\./, ''));
        if (!inText) warnings.push(`"${t}" does not appear in the policy text. Check it before keeping it.`);
        return [{ target: t, inText }];
      });
    const include = targets(raw.include, 'target');
    const exclude = targets(raw.exclude, 'exclusion');
    const requiredHeaders = (Array.isArray(raw.requiredHeaders) ? raw.requiredHeaders : []).flatMap((h) => {
      const name = str((h as Record<string, unknown>)?.name, 100);
      const value = str((h as Record<string, unknown>)?.value, 500);
      if (!name || !value) return [];
      if (!HeaderName.safeParse(name).success || /[\r\n]/.test(value)) {
        warnings.push(`Dropped header "${name}": it cannot be required.`);
        return [];
      }
      return [{ name, value }];
    }).slice(0, 10);
    const rate = typeof raw.maxRequestsPerSecond === 'number' && raw.maxRequestsPerSecond > 0 && raw.maxRequestsPerSecond <= 100 ? raw.maxRequestsPerSecond : null;
    if (include.length === 0) warnings.push('No web targets found. Add them by hand from the policy.');
    await this.audit.record({ action: 'scope.drafted', targetType: 'program', targetId: '(new)', detail: { model, include: include.length, exclude: exclude.length, warnings: warnings.length } });
    return {
      model,
      name: str(raw.name, 120),
      include,
      exclude,
      requiredHeaders,
      userAgent: str(raw.userAgent, 300) || null,
      maxRequestsPerSecond: rate,
      notes: str(raw.notes, 2000),
      warnings,
    };
  }
}
