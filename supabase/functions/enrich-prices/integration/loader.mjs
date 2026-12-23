// Test-only module loader: maps the Deno-style npm: specifier in
// index.ts to a local stub so the REAL function file runs under Node.
export async function resolve(specifier, context, next) {
  if (specifier.startsWith("npm:@supabase/supabase-js")) {
    return { url: new URL("./supabase_stub.mjs", import.meta.url).href, shortCircuit: true };
  }
  return next(specifier, context);
}
