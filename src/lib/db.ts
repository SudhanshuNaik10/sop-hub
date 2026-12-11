import pg from "pg";

const globalForDb = globalThis as unknown as { pool?: pg.Pool };

export function pool(): pg.Pool {
  if (!globalForDb.pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalForDb.pool = new pg.Pool({ connectionString: url, max: 10 });
  }
  return globalForDb.pool;
}

export async function closePool() {
  await globalForDb.pool?.end();
  globalForDb.pool = undefined;
}

export type Db = pg.Pool | pg.PoolClient;

export async function query<T extends pg.QueryResultRow>(sql: string, params: unknown[] = [], db: Db = pool()) {
  return (await db.query<T>(sql, params)).rows;
}

export async function tx<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
