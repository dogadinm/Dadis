import path from "node:path";

const sourceRoot = path.join(import.meta.dirname, "src");
const adapter = /^(adapters|features\/voice\/engine)(\/|$)/;
const platform = /^(@tauri-apps|livekit-client)(\/|$)/;

function sourcePath(filename) {
  return path.relative(sourceRoot, filename).replaceAll(path.sep, "/");
}

// Resolve relative paths before checking them. The voice UI lives under
// features/voice, while the reusable module has its own src/voice directory.
export const layers = {
  meta: { type: "problem", schema: [] },
  create(context) {
    const file = sourcePath(context.filename);
    const core = file.startsWith("voice/");
    const ui = /^(app|features|shared)\//.test(file) && !adapter.test(file);

    function check(source) {
      if (!source) return;
      const report = (message) => context.report({ node: source, message });
      const name = source.value;
      if (typeof name !== "string") {
        if (core || ui) report("Use a literal import so the module boundary can be checked.");
        return;
      }
      const target = name.startsWith(".")
        ? sourcePath(path.resolve(path.dirname(context.filename), name))
        : name.replace(/^\/src\//, "");

      if (core && !(name.startsWith(".") && target.startsWith("voice/"))) {
        report(
          "The voice core may import only its own modules. Inject external services through a port.",
        );
      } else if (!core && target.startsWith("voice/") && !/^voice\/index(\.[jt]s)?$/.test(target)) {
        report("Import voice types and services from the public src/voice index.");
      } else if (ui && (adapter.test(target) || platform.test(name))) {
        report("Wire concrete adapters in src/main.tsx and inject their interfaces.");
      }
    }

    return {
      "ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression, TSImportType":
        (node) => check(node.source),
      TSExternalModuleReference: (node) => check(node.expression),
    };
  },
};
