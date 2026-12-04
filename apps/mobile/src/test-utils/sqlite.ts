/** expo-sqlite for Jest: the same calls on an in-memory Node SQLite, so the app's SQL runs. */
export function mockExpoSqlite() {
  const { DatabaseSync } = jest.requireActual<typeof import("node:sqlite")>("node:sqlite")
  return {
    openDatabaseAsync: async () => {
      const db = new DatabaseSync(":memory:")
      return {
        execAsync: async (sql: string) => db.exec(sql),
        getFirstAsync: async (sql: string, ...params: (string | number)[]) =>
          db.prepare(sql).get(...params) ?? null,
        getAllAsync: async (sql: string, ...params: (string | number)[]) =>
          db.prepare(sql).all(...params),
        runAsync: async (sql: string, ...params: (string | number)[]) =>
          db.prepare(sql).run(...params),
        closeAsync: async () => db.close(),
      }
    },
  }
}
