import { Controller, type MessageEvent, Query, Sse } from '@nestjs/common';
import { interval, map, merge, type Observable } from 'rxjs';
import { EventsService } from './events.service';

@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  /** Server-sent events; a heartbeat every 15 s keeps proxies from closing the stream. */
  @Sse()
  stream(@Query('programId') programId?: string): Observable<MessageEvent> {
    return merge(
      this.events.stream(programId).pipe(map((e) => ({ type: 'app', data: e }))),
      interval(15_000).pipe(map(() => ({ type: 'heartbeat', data: { at: new Date().toISOString() } }))),
    );
  }
}
