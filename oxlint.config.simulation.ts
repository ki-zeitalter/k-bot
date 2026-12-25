// Lint rule for the boundary of the Simulation (ADR 0002): plain TypeScript that knows neither
// three.js nor Rendering nor the browser. `src/simulation/tsconfig.json` leaves out the types of the
// browser; this rule rejects what would bring them back or hide their use from the compiler.
// Oxlint loads it as a plugin; `.oxlintrc.json` says for which files.

type Node = {
  declare?: boolean;
  source?: { type: string; value?: unknown } | null;
};
type Context = {
  filename: string;
  report: (problem: { node: Node; message: string }) => void;
};

/** Files beside the importing one or below it. The Simulation needs no path that leads up. */
const OWN_FILE = /^\.\/(?!.*\.\.(\/|$))/;

function create(context: Context) {
  function checkImport(node: Node): void {
    // An `export` without a source.
    if (!node.source) return;
    const path = node.source.value;
    // A path that is put together while running could be anything.
    if (typeof path !== "string" || !OWN_FILE.test(path))
      context.report({
        node,
        message:
          "The Simulation imports only its own files: no three.js, no Rendering, no packages (ADR 0002).",
      });
  }
  function checkDeclaration(node: Node): void {
    if (node.declare)
      context.report({
        node,
        message:
          "The Simulation declares nothing that exists elsewhere, such as the browser's objects (ADR 0002).",
      });
  }

  return {
    Program(node: Node) {
      const { filename } = context;
      if (!filename.endsWith(".ts") || filename.endsWith(".d.ts"))
        context.report({
          node,
          message:
            "The Simulation consists of .ts files only: the compiler does not check others (ADR 0002).",
        });
    },
    ImportDeclaration: checkImport,
    ImportExpression: checkImport,
    ExportAllDeclaration: checkImport,
    ExportNamedDeclaration: checkImport,
    TSImportType: checkImport,
    ClassDeclaration: checkDeclaration,
    FunctionDeclaration: checkDeclaration,
    TSDeclareFunction: checkDeclaration,
    TSEnumDeclaration: checkDeclaration,
    TSGlobalDeclaration: checkDeclaration,
    TSModuleDeclaration: checkDeclaration,
    VariableDeclaration: checkDeclaration,
  };
}

export default {
  meta: { name: "simulation" },
  rules: { boundary: { create } },
};
