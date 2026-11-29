import { Injectable } from '@nestjs/common';
import { Subject, type Observable } from 'rxjs';
import { filter } from 'rxjs/operators';

/** Small, already-redacted messages pushed to the dashboard. Never raw traffic. */
export interface AppEvent {
  type: string;
  programId?: string;
  at: string;
  data?: Record<string, unknown>;
}

@Injectable()
export class EventsService {
  private readonly subject = new Subject<AppEvent>();

  emit(type: string, programId: string | undefined, data?: Record<string, unknown>): void {
    this.subject.next({ type, ...(programId && { programId }), at: new Date().toISOString(), ...(data && { data }) });
  }

  stream(programId?: string): Observable<AppEvent> {
    return this.subject.pipe(filter((e) => !programId || !e.programId || e.programId === programId));
  }
}
