import { HttpException, Injectable } from '@nestjs/common';
import { CloudModelsService } from './cloud/cloud.service';
import type { CloudJob } from './cloud/providers';
import { OllamaClient } from './ollama.client';

export interface RoutedReply {
  content: string;
  latencyMs: number;
  /** The model that answered: a local model name, or the cloud model's. */
  model: string;
  /** Where the prompt went: "local", or the cloud provider and place. */
  via: 'local' | 'cloud';
  where?: string;
}

/**
 * Sends each job to the local model, unless the program switched that job to
 * a cloud model (Settings → AI, then the program's AI settings, with your
 * password). One place decides, so no job can reach the cloud another way.
 */
@Injectable()
export class ModelRouter {
  constructor(
    private readonly local: OllamaClient,
    private readonly cloud: CloudModelsService,
  ) {}

  /** Where this program's job would go, without sending anything. */
  target(programId: string | null, job: CloudJob) {
    const p = this.cloud.route(programId, job);
    return p ? this.cloud.forProgram(programId!) : null;
  }

  async chat(o: { programId: string | null; job: CloudJob; localModel: string; system: string; user: string; signal?: AbortSignal }): Promise<RoutedReply> {
    const provider = this.cloud.route(o.programId, o.job);
    if (provider && o.programId) {
      const r = await this.cloud.chat(provider, o.programId, o.job, o.system, o.user, o.signal);
      return { content: r.content, latencyMs: r.latencyMs, model: `${r.model} · ${r.provider}`, via: 'cloud', where: r.where };
    }
    const r = await this.local.chat(o.localModel, o.system, o.user, o.signal);
    return { ...r, model: o.localModel, via: 'local' };
  }
}

/** Cloud errors already say what went wrong; anything else is the local server not answering. */
export function modelError(e: unknown, local: string): Error {
  return e instanceof HttpException ? e : new Error(`${local} (${(e as Error).message})`);
}
