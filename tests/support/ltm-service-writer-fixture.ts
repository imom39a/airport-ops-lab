// A secret-free formatter mechanism. These sourceURL labels select the known
// /app frame classes. They do not represent an actual service/container or DB.
const lease = `function acquireWriterLease() {
  try {
    const error = new Error("database is locked");
    Object.assign(error, {code: "ERR_SQLITE_ERROR", errcode: 5, errstr: "database is locked"});
    throw error;
  } catch (error) {
    throw new Error(
      "Another authority process owns this SQLite database, or the local writer lease cannot be acquired.",
      {cause: error},
    );
  }
}
acquireWriterLease;
//# sourceURL=file:///app/apps/service/src/writer-lease.ts`;
const service = `(async function createService() { acquireWriterLease(); })
//# sourceURL=file:///app/apps/service/src/service.ts`;
export const serviceWriterFatalCode = `const acquireWriterLease = eval(${JSON.stringify(lease)});
const createService = eval(${JSON.stringify(service)});
try { await createService(); } catch (error) { throw error; }
//# sourceURL=file:///app/apps/service/src/main.ts`;

// Exact expected bytes from the actual Node24.18.1 mechanism above.
// SHA256 2eae759969c66c29c2feac1cfaddcf33c61d279b53bec36f0cab602a21184bfc; not real container output.
export const serviceWriterFatalDiagnostic = "file:///app/apps/service/src/writer-lease.ts:7\n    throw new Error(\n          ^\n\nError: Another authority process owns this SQLite database, or the local writer lease cannot be acquired.\n    at acquireWriterLease (file:///app/apps/service/src/writer-lease.ts:7:11)\n    at createService (file:///app/apps/service/src/service.ts:1:35)\n    ... 4 lines matching cause stack trace ...\n    at async asyncRunEntryPointWithESMLoader (node:internal/modules/run_main:101:5) {\n  [cause]: Error: database is locked\n      at acquireWriterLease (file:///app/apps/service/src/writer-lease.ts:3:19)\n      at createService (file:///app/apps/service/src/service.ts:1:35)\n      at file:///app/apps/service/src/main.ts:3:13\n      at ModuleJob.run (node:internal/modules/esm/module_job:439:25)\n      at async node:internal/modules/esm/loader:224:26\n      at async ModuleLoader.executeModuleJob (node:internal/modules/esm/loader:221:20)\n      at async asyncRunEntryPointWithESMLoader (node:internal/modules/run_main:101:5) {\n    code: 'ERR_SQLITE_ERROR',\n    errcode: 5,\n    errstr: 'database is locked'\n  }\n}\n\nNode.js v24.18.1\n";

// Exact secret-free bytes captured from the pinned actual service writer refusal.
// 999B/SHA256 f4d49e5540ccc61f75c81a9221506bcb56d8470fedd12411611b0d8122eed7f5.
// Native diagnostic e578e153..., seq21, actual Docker child24314 exit1/eachEOF.
// Tests replay these bytes; they do not launch a service or reconstruct the
// original missing stream. Fresh capture digest equals its earlier digest.
export const capturedServiceWriterDiagnostic = "/app/apps/service/src/writer-lease.ts:16\n    throw new Error(\n          ^\n\nError: Another authority process owns this SQLite database, or the local writer lease cannot be acquired.\n    at acquireWriterLease (/app/apps/service/src/writer-lease.ts:16:11)\n    at createService (/app/apps/service/src/service.ts:223:24)\n    ... 3 lines matching cause stack trace ...\n    at async asyncRunEntryPointWithESMLoader (node:internal/modules/run_main:101:5) {\n  [cause]: Error: database is locked\n      at acquireWriterLease (/app/apps/service/src/writer-lease.ts:11:11)\n      at createService (/app/apps/service/src/service.ts:223:24)\n      at <anonymous> (/app/apps/service/src/main.ts:19:25)\n      at ModuleJob.run (node:internal/modules/esm/module_job:439:25)\n      at async node:internal/modules/esm/loader:643:26\n      at async asyncRunEntryPointWithESMLoader (node:internal/modules/run_main:101:5) {\n    code: 'ERR_SQLITE_ERROR',\n    errcode: 5,\n    errstr: 'database is locked'\n  }\n}\n\nNode.js v24.18.1\n";
