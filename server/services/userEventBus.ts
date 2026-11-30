import type { Response } from 'express';

export class UserEventBus {
  private readonly clients = new Map<string, Set<Response>>();

  subscribe(ownerUid: string, response: Response): () => void {
    const clients = this.clients.get(ownerUid) || new Set<Response>();
    clients.add(response);
    this.clients.set(ownerUid, clients);
    return () => {
      clients.delete(response);
      if (clients.size === 0) this.clients.delete(ownerUid);
    };
  }

  publish(ownerUid: string, event: unknown): void {
    const payload = `data: ${JSON.stringify(event)}\n\n`;
    for (const client of this.clients.get(ownerUid) || []) client.write(payload);
  }
}
