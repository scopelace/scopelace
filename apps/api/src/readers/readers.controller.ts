import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpException, Inject, Injectable, NotFoundException, Param, Patch, Post, Put } from '@nestjs/common';
import { ReaderDefinition, readerMatches, runReader, TOOL_READERS, ZodError } from '@scopelace/core';
import { ModelRouter } from '../ai/model-router';
import { AuditService } from '../audit/audit.service';
import { APP_CONFIG, type AppConfig } from '../config';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const MAX_SAMPLE = 2_000_000;

const READER_SYSTEM = `You write a reader for a security or QA tool's output file, as JSON, for ScopeLace.
A reader only maps fields; it never runs anything. Answer with ONE JSON object and nothing else:
{
  "id": "lowercase-dashes, from the tool name",
  "name": "Tool name",
  "format": "jsonl" (one JSON object per line) | "json" (one JSON document holding a list) | "csv" (header row) | "lines" (plain text, read with a pattern),
  "recordsPath": "dot path to the list inside a json document, or omit for a top-level list",
  "linePattern": "only for lines: a regular expression with named groups, e.g. ^(?<url>https?://\\S+) \\[(?<status>\\d{3})\\]",
  "detect": { "keys": ["fields every result has"], "contains": "text near the start", "fileName": "^name-pattern" } (at least one),
  "produces": "finding" (a weakness to verify) | "lead" (a host, service, parameter, route, code issue…) | "traffic" (a request that was seen),
  "leadKind": "host" | "service" | "tls" | "code" | "secret" | "parameter" | "route" (for leads),
  "map": { "url": "field", "host": "field", "port": "field", "method": "field", "status": "field", "title": "field", "severity": "field", "ruleId": "field", "detail": "field", "evidence": ["field", "…"] },
  "defaultSeverity": "info" | "low" | "medium" | "high" | "critical",
  "severityMap": { "the tool's word": "info|low|medium|high|critical" }
}
Field names are dot paths into one result (for csv: column names; for lines: group names). Use only fields that exist in the sample.
Map url (or host) and title whenever the sample has them. Prefer "finding" for vulnerabilities, "lead" for inventory and code results, "traffic" for crawls and probes.`;

/**
 * Tool readers the user writes as field mappings, for tools ScopeLace does
 * not know. Applied before the built-in readers when a file matches.
 */
@Injectable()
export class ReadersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly router: ModelRouter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * The local model proposes a reader for a sample of an unknown tool's output.
   * Only a field mapping comes back (nothing it says is run); it is checked like a
   * hand-made reader and tried on the sample, and an invalid answer is sent back
   * once with the error. Always the local model: a sample is raw tool output and
   * may hold target data, so it never goes to a cloud model. Nothing is saved.
   */
  async suggest(body: { sample?: unknown; fileName?: unknown; name?: unknown }) {
    if (typeof body.sample !== 'string' || body.sample.trim().length < 20) throw new BadRequestException('Paste a sample of the tool output first (a few lines or results)');
    const sample = body.sample.slice(0, 6000);
    const fileName = typeof body.fileName === 'string' ? body.fileName.slice(0, 200) : '';
    const hint = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const ask = [hint ? `Tool: ${hint}` : '', fileName ? `File name: ${fileName}` : '', 'Sample of its output:', sample].filter(Boolean).join('\n');
    const model = this.config.models.triage;
    let lastError = '';
    let content = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const user = attempt === 0 ? ask : `${ask}\n\nYour previous answer was not valid: ${lastError}\nPrevious answer: ${content.slice(0, 1500)}\nAnswer again with corrected JSON only.`;
      try {
        content = (await this.router.chat({ programId: null, job: 'rules', localModel: model, system: READER_SYSTEM, user })).content;
      } catch (e) {
        if (e instanceof HttpException) throw e;
        throw new ConflictException(`The local model is not reachable (${(e as Error).message}). Start Ollama, or fill in the reader by hand.`);
      }
      try {
        const raw = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)) as unknown;
        const definition = this.parse(raw);
        const tried = this.test({ definition, sample, fileName });
        if (tried.counts.traffic + tried.counts.findings + tried.counts.leads === 0) throw new Error('the reader reads nothing from the sample: check the format, recordsPath and field names');
        await this.audit.record({ action: 'reader.suggested', targetType: 'reader', targetId: definition.id, detail: { model, attempts: attempt + 1 } });
        return { model, attempts: attempt + 1, definition, test: tried };
      } catch (e) {
        lastError = e instanceof HttpException ? String((e.getResponse() as { message?: unknown }).message ?? e.message) : (e as Error).message;
      }
    }
    throw new BadRequestException(`The local model did not produce a reader that works on this sample (${lastError.slice(0, 300)}). Fill it in by hand, or paste a longer sample.`);
  }

  private parse(definition: unknown): ReaderDefinition {
    try {
      return ReaderDefinition.parse(definition);
    } catch (err) {
      if (err instanceof ZodError) throw new BadRequestException(err.issues.map((i) => `${i.path.join('.') || 'reader'}: ${i.message}`).join('; '));
      throw err;
    }
  }

  async list() {
    const custom = await this.prisma.customReader.findMany({ orderBy: { name: 'asc' } });
    return {
      builtIn: TOOL_READERS.map((r) => ({ id: r.id, label: r.label, gives: r.gives })),
      custom: custom.map((c) => ({ id: c.id, name: c.name, enabled: c.enabled, definition: c.definition, updatedAt: c.updatedAt })),
    };
  }

  /** The enabled readers, for the importer. */
  async enabled(): Promise<ReaderDefinition[]> {
    const rows = await this.prisma.customReader.findMany({ where: { enabled: true } });
    return rows.flatMap((r) => {
      const d = ReaderDefinition.safeParse(r.definition);
      return d.success ? [d.data] : [];
    });
  }

  /** Try a definition on a sample without saving anything. */
  test(body: { definition?: unknown; sample?: unknown; fileName?: unknown }) {
    const def = this.parse(body.definition);
    if (typeof body.sample !== 'string' || !body.sample.trim()) throw new BadRequestException('Paste a sample of the tool output');
    const sample = body.sample.slice(0, MAX_SAMPLE);
    const matches = readerMatches(def, sample, typeof body.fileName === 'string' ? body.fileName : '');
    let out;
    try {
      out = runReader(def, sample);
    } catch (err) {
      throw new BadRequestException(`The sample does not read with this definition: ${(err as Error).message}`);
    }
    return {
      matches,
      counts: { traffic: out.entries.length, findings: out.findings.length, leads: out.leads?.length ?? 0 },
      preview: {
        traffic: out.entries.slice(0, 10).map((e) => ({ method: e.request.method, url: e.request.url, status: e.response.status })),
        findings: out.findings.slice(0, 10),
        leads: (out.leads ?? []).slice(0, 10),
      },
    };
  }

  async save(definition: unknown) {
    const def = this.parse(definition);
    if (TOOL_READERS.some((r) => r.id === def.id)) throw new BadRequestException(`"${def.id}" is a built-in reader: pick another id`);
    const row = await this.prisma.customReader.upsert({
      where: { id: def.id },
      create: { id: def.id, name: def.name, definition: def as unknown as Prisma.InputJsonValue },
      update: { name: def.name, definition: def as unknown as Prisma.InputJsonValue },
    });
    await this.audit.record({ action: 'reader.saved', targetType: 'reader', targetId: def.id });
    return row;
  }

  async setEnabled(id: string, enabled: unknown) {
    if (typeof enabled !== 'boolean') throw new BadRequestException('Send {"enabled": true|false}');
    if (!(await this.prisma.customReader.findUnique({ where: { id } }))) throw new NotFoundException('No such reader');
    return this.prisma.customReader.update({ where: { id }, data: { enabled } });
  }

  async remove(id: string) {
    const { count } = await this.prisma.customReader.deleteMany({ where: { id } });
    if (!count) throw new NotFoundException('No such reader');
    await this.audit.record({ action: 'reader.removed', targetType: 'reader', targetId: id });
    return { ok: true };
  }
}

@Controller('readers')
export class ReadersController {
  constructor(private readonly readers: ReadersService) {}

  @Get()
  list() {
    return this.readers.list();
  }

  @Post('suggest')
  suggest(@Body() body: { sample?: unknown; fileName?: unknown; name?: unknown }) {
    return this.readers.suggest(body ?? {});
  }

  @Post('test')
  test(@Body() body: { definition?: unknown; sample?: unknown; fileName?: unknown }) {
    return this.readers.test(body ?? {});
  }

  @Put()
  save(@Body() body: { definition?: unknown }) {
    return this.readers.save(body?.definition);
  }

  @Patch(':id')
  setEnabled(@Param('id') id: string, @Body() body: { enabled?: unknown }) {
    return this.readers.setEnabled(id, body?.enabled);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.readers.remove(id);
  }
}
