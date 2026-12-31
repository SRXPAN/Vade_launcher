/** The few Workers runtime types the relay uses (no dependency on @cloudflare/workers-types). */
declare module 'cloudflare:workers' {
  export abstract class DurableObject<Env = unknown> {
    protected readonly ctx: DurableObjectState;
    protected readonly env: Env;
    constructor(ctx: DurableObjectState, env: Env);
  }
}

interface WorkerSocket {
  accept(): void;
  send(text: string): void;
  close(code?: number, reason?: string): void;
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}

declare const WebSocketPair: { new (): { 0: WorkerSocket; 1: WorkerSocket } };

interface DurableObjectState {
  storage: {
    get<T>(key: string): Promise<T | undefined>;
    put(key: string, value: unknown): Promise<void>;
  };
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>;
  acceptWebSocket(ws: WorkerSocket, tags?: string[]): void;
  getWebSockets(tag?: string): WorkerSocket[];
}

interface DurableObjectNamespace {
  getByName(name: string): { fetch(req: Request): Promise<Response> };
}
