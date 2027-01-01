// Lint rule for the boundary of the Simulation (ADR 0009): plain TypeScript that knows neither
// three.js nor Rendering nor the browser. `src/simulation/tsconfig.json` leaves out the types of the
// browser; this rule rejects what would bring them back or hide their use from the compiler.
// It also rejects `Math.random`, and `.oxlintrc.json` rejects `Date`: random numbers and time come only
// from the Simulation, so that it stays repeatable.
// Oxlint loads it as a plugin; `.oxlintrc.json` says for which files.

type Node = {
  declare?: boolean;
  source?: { type: string; value?: unknown } | null;
};
type Identifier = Node & {
  name: string;
  parent: {
    type: string;
    computed?: boolean;
    object?: unknown;
    property?: { name?: string };
  };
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
          "The Simulation imports only its own files: no three.js, no Rendering, no packages (ADR 0009).",
      });
  }
  function checkDeclaration(node: Node): void {
    if (node.declare)
      context.report({
        node,
        message:
          "The Simulation declares nothing that exists elsewhere, such as the browser's objects (ADR 0009).",
      });
  }
  /** Allows only `Math.name`: any other use, such as `const M = Math`, could hide `Math.random`. */
  function checkMath(node: Identifier): void {
    if (node.name !== "Math") return;
    const { parent } = node;
    const direct =
      parent.type === "MemberExpression" &&
      parent.object === node &&
      !parent.computed;
    if (!direct || parent.property?.name === "random")
      context.report({
        node,
        message:
          "The Simulation uses Math only directly, as in Math.sin, and never Math.random: random numbers come only from the Simulation, so that it stays repeatable (ADR 0009).",
      });
  }

  return {
    Identifier: checkMath,
    Program(node: Node) {
      const { filename } = context;
      if (!filename.endsWith(".ts") || filename.endsWith(".d.ts"))
        context.report({
          node,
          message:
            "The Simulation consists of .ts files only: the compiler does not check others (ADR 0009).",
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
