import type { Database } from 'better-sqlite3';

/**
 * Holds the open database. A restore replaces the database file underneath the server, so routes
 * always go through `store.db` and `reopen()` swaps in the new connection.
 */
export class DbStore {
  private current: Database;
  constructor(private readonly open: () => Database) {
    this.current = open();
  }
  get db(): Database {
    return this.current;
  }
  /** Closes the connection and opens the file again (after a restore replaced it). */
  reopen(): void {
    this.current.close();
    this.current = this.open();
  }
  close(): void {
    this.current.close();
  }
}
