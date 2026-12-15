// What the engine needs from the chain, as an interface: the real one sends
// with the seeding wallet (lib/alwaysOn/seeder), tests use a simulated
// GoodDrops contract and G$ token (lib/alwaysOn/fakeChain).

export interface ChainDrop {
  dropper: string;      // lowercase
  amount: bigint;
  status: number;       // 0 active, 1 claimed, 2 taken back
  expiry: number;
}

export type Sent = (tx: string) => Promise<void>;

export interface TxResult { tx: string; ok: boolean }

export interface Chain {
  /** The seeding wallet, lowercase. */
  seeder: string;
  /** Chain time, seconds. */
  now(): Promise<number>;
  /** Next nonce the seeding wallet will use (pending included). */
  nonce(): Promise<number>;
  celo(): Promise<bigint>;
  /** The seeding wallet's G$. */
  gBalance(): Promise<bigint>;
  /** Each sponsor's G$ balance and what they approved the seeding wallet to pull, in one read. */
  funds(owners: string[]): Promise<Map<string, { balance: bigint; allowance: bigint }>>;
  /** Make sure the seeding wallet lets the GoodDrops contract take its G$. Moves no G$; a no-op when already set. */
  prepare(): Promise<void>;

  // Every send calls `sent(tx)` as soon as the transaction is broadcast, before
  // waiting for it, so the engine has the hash stored if the run dies there.
  pull(from: string, wei: bigint, sent: Sent): Promise<TxResult>;
  refund(to: string, wei: bigint, sent: Sent): Promise<TxResult>;
  createMany(points: { lat: number; lng: number }[], weiEach: bigint, expiry: number, hint: string, sent: Sent): Promise<TxResult & { ids: string[] }>;
  reclaim(ids: string[], sent: Sent): Promise<TxResult>;

  /** A sent transaction's outcome; ids are DropCreated ids when it created drops. */
  receipt(tx: string): Promise<{ status: "success" | "reverted" | "unknown"; ids: string[] }>;
  /** Any number of drops, read together (the real one batches them into multicalls). */
  getDrops(ids: string[]): Promise<(ChainDrop | null)[]>;
}
