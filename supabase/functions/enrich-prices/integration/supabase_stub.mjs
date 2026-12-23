// Test-only stand-in for @supabase/supabase-js: a chainable, thenable
// query recorder. Reads rows from the current scenario's db, records
// every write (update/upsert/delete) into the scenario's ops list.
export function createClient() {
  const S = globalThis.__IT; // current scenario holder
  return {
    from(table) {
      const q = { table, op: "select", calls: [], payload: null };
      const b = {};
      const chain = (name) => (...args) => {
        if (name === "update" || name === "upsert" || name === "delete") {
          q.op = name;
          q.payload = args[0] ?? null;
        }
        q.calls.push([name, args]);
        return b;
      };
      for (const m of ["select", "or", "order", "limit", "eq", "is", "not", "contains", "gt", "update", "upsert", "delete", "maybeSingle", "single"]) {
        b[m] = chain(m);
      }
      b.then = (res, rej) => {
        S.ops.push(q);
        let data = null;
        if (q.op === "select") {
          data = S.db[table] ?? [];
          if (q.calls.some((c) => c[0] === "maybeSingle" || c[0] === "single")) {
            data = data[0] ?? null;
          }
        }
        return Promise.resolve({ data, error: null }).then(res, rej);
      };
      return b;
    },
  };
}
